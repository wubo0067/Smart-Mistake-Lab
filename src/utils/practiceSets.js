/**
 * 题集与组题纯工具模块：
 * - 按学生 + 学科隔离的本地组题篮读写、增删、去重与排序；
 * - 智能快组抽题算法（支持掌握度/标签/难度/优先策略/换一批）；
 * - 防剧透思路提取（复用 summaryFormat.parseSummary）；
 * - 计时格式化、默认题集命名、正确率计算。
 */
import { parseSummary } from './summaryFormat.js';

export const DRAFT_BASKET_LS_KEY = 'mnb_practice_draft_basket_v1';

function basketScopeKey(studentId, subject) {
  const sid = studentId != null && studentId !== '' ? String(studentId) : 'default';
  const subj = (subject || '').trim() || 'default';
  return `${sid}::${subj}`;
}

function readAllDrafts(storage) {
  if (!storage || typeof storage.getItem !== 'function') return {};
  try {
    const raw = storage.getItem(DRAFT_BASKET_LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function loadDraftBasket(storage, studentId, subject) {
  const all = readAllDrafts(storage);
  const key = basketScopeKey(studentId, subject);
  const arr = all[key];
  if (!Array.isArray(arr)) return [];
  return arr.filter((p) => typeof p === 'string' && p.trim().length > 0);
}

export function saveDraftBasket(storage, studentId, subject, filePaths) {
  if (!storage || typeof storage.setItem !== 'function') return;
  try {
    const all = readAllDrafts(storage);
    const key = basketScopeKey(studentId, subject);
    const clean = dedupeFilePaths(filePaths);
    if (clean.length === 0) {
      delete all[key];
    } else {
      all[key] = clean;
    }
    storage.setItem(DRAFT_BASKET_LS_KEY, JSON.stringify(all));
  } catch {
    // 忽略隐私模式或配额限制
  }
}

export function dedupeFilePaths(filePaths) {
  const seen = new Set();
  const out = [];
  for (const p of filePaths || []) {
    if (typeof p !== 'string') continue;
    const trimmed = p.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function toggleDraftItem(list, filePath) {
  const clean = (filePath || '').trim();
  if (!clean) return list.slice();
  const idx = list.indexOf(clean);
  if (idx >= 0) {
    return list.filter((_, i) => i !== idx);
  }
  return [...list, clean];
}

export function addDraftItems(list, filePaths) {
  return dedupeFilePaths([...(list || []), ...(filePaths || [])]);
}

export function removeDraftItems(list, filePaths) {
  const removeSet = new Set(filePaths || []);
  return (list || []).filter((p) => !removeSet.has(p));
}

export function moveDraftItem(list, fromIdx, toIdx) {
  if (
    !Array.isArray(list) ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= list.length ||
    toIdx >= list.length ||
    fromIdx === toIdx
  ) {
    return Array.isArray(list) ? list.slice() : [];
  }
  const next = list.slice();
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

function normalizeMastery(raw) {
  if (raw === 'mastered' || raw === 'practice' || raw === 'unfamiliar') {
    return raw;
  }
  return 'unfamiliar';
}

function masteryLabel(m) {
  if (m === 'mastered') return '已掌握';
  if (m === 'practice') return '勤复习';
  return '待攻克';
}

function parseTimestampMs(raw) {
  if (!raw) return 0;
  const iso = String(raw).trim().replace(' ', 'T');
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function daysSince(tsMs, nowMs) {
  if (!tsMs) return null;
  const diff = Math.max(0, nowMs - tsMs);
  return Math.floor(diff / (24 * 60 * 60 * 1000));
}

function seededShuffle(items, seed) {
  const arr = items.slice();
  let s = (Number(seed) + 1) * 2654435761 >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * 智能快组抽题算法：返回 { picked, totalMatched, reasons }。
 */
export function smartPickProblems(problems, options = {}) {
  const {
    count = 10,
    masteries = ['unfamiliar', 'practice'],
    tags = [],
    tagMode = 'or',
    minDifficulty = 1,
    maxDifficulty = 5,
    strategy = 'overdue_first',
    seed = 0,
    nowMs = Date.now(),
  } = options;

  const targetCount = Math.max(1, Number(count) || 10);
  const masterySet = new Set((masteries || []).map(normalizeMastery));
  const tagList = (tags || []).map((t) => String(t).trim()).filter(Boolean);
  const lo = Math.min(minDifficulty, maxDifficulty);
  const hi = Math.max(minDifficulty, maxDifficulty);

  const matched = (problems || []).filter((p) => {
    if (!p || !p.file_path) return false;
    const m = normalizeMastery(p.mastery);
    if (masterySet.size > 0 && !masterySet.has(m)) return false;

    const diff = typeof p.difficulty === 'number' ? p.difficulty : 3;
    if (diff < lo || diff > hi) return false;

    if (tagList.length > 0) {
      const pTags = new Set(Array.isArray(p.tags) ? p.tags : []);
      if (tagMode === 'and') {
        if (!tagList.every((t) => pTags.has(t))) return false;
      } else if (!tagList.some((t) => pTags.has(t))) {
        return false;
      }
    }
    return true;
  });

  let ordered;
  if (strategy === 'random') {
    ordered = seededShuffle(matched, seed);
  } else {
    const sorted = matched.slice().sort((a, b) => {
      const ma = normalizeMastery(a.mastery);
      const mb = normalizeMastery(b.mastery);
      const ca = a.practice_count || 0;
      const cb = b.practice_count || 0;
      const ta = parseTimestampMs(a.last_practiced_at);
      const tb = parseTimestampMs(b.last_practiced_at);
      const da = typeof a.difficulty === 'number' ? a.difficulty : 3;
      const db = typeof b.difficulty === 'number' ? b.difficulty : 3;

      if (strategy === 'least_practiced') {
        if (ca !== cb) return ca - cb;
        const mRank = { unfamiliar: 0, practice: 1, mastered: 2 };
        if (mRank[ma] !== mRank[mb]) return mRank[ma] - mRank[mb];
        return ta - tb;
      }
      if (strategy === 'hardest_first') {
        if (da !== db) return db - da;
        if (ca !== cb) return ca - cb;
        return ta - tb;
      }
      // 默认 overdue_first：从未练过优先，其次最久未练，其次练次最少
      if ((ta === 0) !== (tb === 0)) return ta === 0 ? -1 : 1;
      if (ta !== tb) return ta - tb;
      if (ca !== cb) return ca - cb;
      const mRank = { unfamiliar: 0, practice: 1, mastered: 2 };
      return mRank[ma] - mRank[mb];
    });

    // 通过 seed 循环偏移候选窗，使点击「换一批」能平滑换出下一组题目
    if (seed > 0 && sorted.length > 1) {
      const shift = (seed * Math.max(1, Math.min(targetCount, sorted.length - 1))) % sorted.length;
      ordered = [...sorted.slice(shift), ...sorted.slice(0, shift)];
    } else {
      ordered = sorted;
    }
  }

  const picked = ordered.slice(0, targetCount);
  const reasons = {};
  for (const p of picked) {
    const m = normalizeMastery(p.mastery);
    const diff = typeof p.difficulty === 'number' ? p.difficulty : 3;
    const cnt = p.practice_count || 0;
    const ts = parseTimestampMs(p.last_practiced_at);
    const days = daysSince(ts, nowMs);

    if (strategy === 'hardest_first' && diff >= 4) {
      reasons[p.file_path] = `${diff}★ 难题 · ${masteryLabel(m)}`;
    } else if (strategy === 'least_practiced') {
      reasons[p.file_path] = cnt === 0 ? `${masteryLabel(m)} · 未练过` : `${masteryLabel(m)} · 练 ${cnt} 次`;
    } else if (ts === 0) {
      reasons[p.file_path] = `${masteryLabel(m)} · 未练过`;
    } else if (days !== null && days >= 1) {
      reasons[p.file_path] = `${masteryLabel(m)} · ${days} 天未练`;
    } else {
      reasons[p.file_path] = `${masteryLabel(m)} · ${diff}★`;
    }
  }

  return {
    picked,
    totalMatched: matched.length,
    reasons,
  };
}

/**
 * 从 AI summary 中提取防剧透「思路（idea）」引导句，不泄露后续解题步骤与结论。
 */
export function extractIdeaHints(summary) {
  if (!summary || typeof summary !== 'string') return [];
  const parsed = parseSummary(summary);
  const hints = [];
  for (const sec of parsed.sections || []) {
    for (const block of sec.blocks || []) {
      if (block.type === 'idea' && block.text) {
        hints.push({
          label: sec.label || null,
          text: block.text,
        });
      }
    }
  }
  return hints;
}

export function formatDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) {
    return `${h}:${pad(m)}:${pad(s)}`;
  }
  return `${pad(m)}:${pad(s)}`;
}

export function buildDefaultSetName(
  subject,
  { sourceType = 'manual', tags = [], now = new Date() } = {}
) {
  const subj = (subject || '').trim() || '错题';
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  if (Array.isArray(tags) && tags.length === 1 && tags[0]) {
    const shortTag = String(tags[0]).trim().slice(0, 12);
    return `${subj} · ${shortTag}专练 (${mm}-${dd})`;
  }
  if (sourceType === 'smart') {
    return `${subj} · 智能快组 (${mm}-${dd})`;
  }
  if (sourceType === 'retry') {
    return `${subj} · 二刷巩固 (${mm}-${dd})`;
  }
  return `${subj} · 错题专练 (${mm}-${dd})`;
}

export function computeSetAccuracy(session) {
  if (!session) return null;
  const correct = Number(session.correct_count) || 0;
  const wrong = Number(session.wrong_count) || 0;
  const answered = correct + wrong;
  if (answered <= 0) return null;
  return Math.round((correct / answered) * 100);
}
