/**
 * 作业卷批改前端纯工具模块：
 * - 四态判定与题型元信息；
 * - 默认卷名生成、正确率计算；
 * - 将批改题目转为错题库三段式 AI 解析（兼容 AiSummaryView）；
 * - 框选裁图坐标归一化与多页顺序调整。
 */

export const VERDICT_META = {
  correct: { label: '正确', icon: '✅', cls: 'correct' },
  partial: { label: '部分正确', icon: '⚠️', cls: 'partial' },
  wrong: { label: '错误', icon: '❌', cls: 'wrong' },
  blank: { label: '未作答', icon: '⚪', cls: 'blank' },
};

export const BASIS_META = {
  reference: { label: '教师依据', cls: 'reference' },
  mixed: { label: '混合依据', cls: 'mixed' },
  ai: { label: 'AI 自解', cls: 'ai' },
};

export function formatHomeworkAccuracyDisplay(paper) {
  if (!paper || typeof paper !== 'object') return '0%';
  const total = Number(paper.total_questions) || 0;
  const review = Number(paper.needs_review_count) || 0;
  const judged =
    paper.judged_count !== undefined && paper.judged_count !== null
      ? Number(paper.judged_count) || 0
      : Math.max(0, total - review);
  if (judged <= 0 && review > 0) return '待复核';
  return `${paper.accuracy_rate ?? 0}%`;
}

export const QUESTION_TYPE_META = {
  choice: '选择题',
  blank: '填空题',
  solution: '解答题',
};

export const STEP_STATUS_META = {
  ok: { icon: '✓', label: '正确', cls: 'ok' },
  error: { icon: '✗', label: '出错', cls: 'error' },
  missing: { icon: '!', label: '漏步', cls: 'missing' },
  unknown: { icon: '?', label: '待核查', cls: 'unknown' },
};

export function buildDefaultPaperTitle(subject, now = new Date()) {
  const subj = String(subject || '').trim();
  if (!subj) return '';
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${subj}作业卷 · ${mm}-${dd}`;
}

export function canStartHomeworkGrading({ subject = '', pageCount = 0, grading = false } = {}) {
  return Boolean(String(subject || '').trim()) && Number(pageCount) > 0 && !grading;
}

export function computeHomeworkAccuracy({ correct = 0, partial = 0, total = 0 } = {}) {
  const t = Number(total) || 0;
  if (t <= 0) return 0;
  const c = Number(correct) || 0;
  const p = Number(partial) || 0;
  return Math.round(((c + 0.5 * p) / t) * 1000) / 10;
}

export function buildMistakeSummaryFromGradedQuestion(q) {
  if (!q || typeof q !== 'object') return '';
  const parts = [];
  const analysis = String(q.analysis || '').trim();
  const deductions = Array.isArray(q.deduction_points)
    ? q.deduction_points.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const modelSol = String(q.model_solution || '').trim();
  const stdAns = String(q.standard_answer || '').trim();

  if (analysis) {
    parts.push(`思路：${analysis}`);
  } else if (deductions.length > 0) {
    parts.push(`思路：注意本次失分点：${deductions.join('；')}。`);
  }

  if (modelSol) {
    parts.push(modelSol);
  }
  if (deductions.length > 0) {
    parts.push(`**易错扣分点**：\n${deductions.map((d) => `- ${d}`).join('\n')}`);
  }
  if (stdAns) {
    parts.push(`结论：${stdAns}`);
  }
  return parts.join('\n\n').trim();
}

export function normalizeCropBox(startPt, endPt, boundsW, boundsH) {
  const w = Number(boundsW) || 0;
  const h = Number(boundsH) || 0;
  if (w <= 0 || h <= 0 || !startPt || !endPt) return null;

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const x1 = clamp01(Math.min(startPt.x, endPt.x) / w);
  const y1 = clamp01(Math.min(startPt.y, endPt.y) / h);
  const x2 = clamp01(Math.max(startPt.x, endPt.x) / w);
  const y2 = clamp01(Math.max(startPt.y, endPt.y) / h);
  const width = x2 - x1;
  const height = y2 - y1;
  if (width < 0.02 || height < 0.02) return null;
  return { x: x1, y: y1, width, height };
}

export function movePageItem(pages, fromIdx, toIdx) {
  if (
    !Array.isArray(pages) ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= pages.length ||
    toIdx >= pages.length ||
    fromIdx === toIdx
  ) {
    return Array.isArray(pages) ? pages.slice() : [];
  }
  const next = pages.slice();
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

const COMMENT_TRANSITION_RE =
  /([。！？])\s*(?=(?:亮点肯定|核心失分点|核心失分|主要失分|最关键的失分|唯一的小遗憾|不足之处|失分点|需要注意的是|提分建议|建议今后|建议你|建议养成|建议|另外|此外|继续保持|希望|总的来说))/g;

const COMMENT_INLINE_ENUM_RE = /([：；])\s*(?=(?:一是|二是|三是|四是|其一|其二|其三))/g;

const COMMENT_LEAD_RE =
  /^(亮点肯定|核心失分点|核心失分|主要失分|提分建议|改进建议|学习建议|复习建议|总结|一是|二是|三是|四是|其一|其二|其三)\s*([：:])?\s*(.*)$/;

function splitCommentParagraphs(body) {
  const cleaned = String(body || '').trim();
  if (!cleaned) return [];
  const rawLines = cleaned.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const out = [];
  for (const line of rawLines) {
    let chunks = [line];
    if (line.length > 35) {
      chunks = line
        .replace(COMMENT_TRANSITION_RE, '$1\n')
        .replace(COMMENT_INLINE_ENUM_RE, '$1\n')
        .split('\n')
        .map((c) => c.trim())
        .filter(Boolean);
    }
    for (const chunk of chunks) {
      const m = chunk.match(COMMENT_LEAD_RE);
      if (m && m[3]) {
        out.push({ lead: m[1] + (m[2] || ''), text: m[3].trim() });
      } else {
        out.push({ lead: '', text: chunk });
      }
    }
  }
  return out;
}

/**
 * 将 AI 老师整卷点评解析为结构化分段：
 * - 自动拆分【第 1 部分】/【第 1~4 页】/【第 5 页】等分批标题；
 * - 保留显式换行，并对历史已批改的长段落按中文转折词/「一是/二是」智能切分；
 * - 提取段首引导词（如「亮点肯定：」「核心失分点：」「提分建议：」）便于加粗突出。
 */
export function formatTeacherCommentSections(rawComment) {
  const text = String(rawComment || '').trim();
  if (!text) return [];

  const headerRe = /【([^】]{1,24})】/g;
  const matches = Array.from(text.matchAll(headerRe));
  if (matches.length === 0) {
    const paragraphs = splitCommentParagraphs(text);
    return paragraphs.length > 0 ? [{ heading: '', paragraphs }] : [];
  }

  const sections = [];
  const leading = text.slice(0, matches[0].index).trim();
  if (leading) {
    const leadParas = splitCommentParagraphs(leading);
    if (leadParas.length > 0) sections.push({ heading: '', paragraphs: leadParas });
  }

  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const heading = m[1].trim();
    const start = m.index + m[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const body = text.slice(start, end).trim();
    const paragraphs = splitCommentParagraphs(body);
    if (heading || paragraphs.length > 0) {
      sections.push({ heading, paragraphs });
    }
  }
  return sections;
}

/**
 * 按页汇总题目数量与对错状态，用于左侧缩略图徽标与「仅看当前页」统计。
 */
export function summarizeQuestionsByPage(questions = [], pages = []) {
  const map = new Map();
  for (const pg of pages || []) {
    const pidx = Number(pg?.page_index) || 1;
    map.set(pidx, {
      pageIndex: pidx,
      total: 0,
      correctCount: 0,
      partialCount: 0,
      wrongCount: 0,
      blankCount: 0,
      needsReviewCount: 0,
    });
  }
  for (const q of questions || []) {
    const pidx = Number(q?.page_index) || 1;
    if (!map.has(pidx)) {
      map.set(pidx, {
        pageIndex: pidx,
        total: 0,
        correctCount: 0,
        partialCount: 0,
        wrongCount: 0,
        blankCount: 0,
        needsReviewCount: 0,
      });
    }
    const stat = map.get(pidx);
    stat.total += 1;
    const pendingReview = Boolean(
      q?.pending_review ?? (q?.needs_review && !q?.review_confirmed && !q?.manual_verdict)
    );
    if (pendingReview) {
      stat.needsReviewCount += 1;
      continue;
    }
    const ev = q?.effective_verdict || q?.manual_verdict || q?.verdict || 'wrong';
    if (ev === 'correct') stat.correctCount += 1;
    else if (ev === 'partial') stat.partialCount += 1;
    else if (ev === 'blank') stat.blankCount += 1;
    else stat.wrongCount += 1;
  }
  return map;
}
