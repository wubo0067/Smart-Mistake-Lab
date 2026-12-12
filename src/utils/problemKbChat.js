/**
 * 错题页内嵌知识库伴学对话纯工具模块：
 * - 构造与剥离「附带错题背景」上下文块（气泡只展示简洁提问，历史会话同样清爽）；
 * - 生成知识点 / 本题快问提示语；
 * - 将知识库 Markdown 回复净化为可摘录到「我的解答」的安全富文本 HTML。
 */
import { sanitizeSolutionHtml, solutionHtmlToPlainText } from './solutionRichText.js';

export const KB_CTX_DELIMITER = '\n\n---\n【当前错题背景 · 供参考】\n';
export const KB_FLOAT_RECT_LS_KEY = 'mnb_kb_float_rect_v1';
export const KB_FLOAT_MIN_W = 340;
export const KB_FLOAT_MIN_H = 360;
export const KB_FLOAT_MARGIN = 16;

const KB_TRAILING_IMAGES_RE = /\n-{3,}\s*\n+#{1,6}\s*【教材原图】[\s\S]*$/;

function clipText(raw, maxLen) {
  const s = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen).trimEnd()}…`;
}

function escapeHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildProblemContextText(problem) {
  if (!problem || typeof problem !== 'object') return '';
  const lines = [];
  if (problem.subject) lines.push(`学科：${String(problem.subject).trim()}`);
  if (problem.title) lines.push(`题目标题：${String(problem.title).trim()}`);
  if (Array.isArray(problem.tags) && problem.tags.length > 0) {
    lines.push(`知识点标签：${problem.tags.join('、')}`);
  }
  const ocr = clipText(problem.content, 420);
  if (ocr) lines.push(`题干摘要：${ocr}`);
  const summary = clipText(problem.summary, 360);
  if (summary) lines.push(`现有AI思路摘要：${summary}`);
  return lines.join('\n');
}

export function buildProblemKbPayload({ question, problem, includeContext = true } = {}) {
  const q = String(question || '').trim();
  if (!q) return '';
  if (!includeContext || !problem) return q;
  const ctx = buildProblemContextText(problem);
  if (!ctx) return q;
  return `${q}${KB_CTX_DELIMITER}${ctx}`;
}

export function stripProblemKbContext(rawMessage) {
  const full = String(rawMessage || '');
  const idx = full.indexOf(KB_CTX_DELIMITER);
  if (idx < 0) {
    return { displayQuestion: full, contextBlock: '' };
  }
  return {
    displayQuestion: full.slice(0, idx).trim(),
    contextBlock: full.slice(idx + KB_CTX_DELIMITER.length).trim(),
  };
}

export function buildTagAskPrompt(tag, subject = '') {
  const cleanTag = String(tag || '').trim();
  const cleanSubj = String(subject || '').trim();
  if (!cleanTag) return '';
  return `请结合教材系统讲解${cleanSubj ? `${cleanSubj}中的` : ''}「${cleanTag}」：核心定义/公式、解题套路和常见易错点。`;
}

export function buildProblemAskPrompt() {
  return '请结合教材知识点讲解这道题的核心考点和解题突破口。';
}

export function buildSelectionAskPrompt(selectedText, subject = '') {
  const clean = String(selectedText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length < 2) return '';
  const clipped = clipText(clean, 160);
  const cleanSubj = String(subject || '').trim();
  return `请结合${cleanSubj}教材详细讲解解题过程中提到的「${clipped}」：概念含义、核心公式与在这类题中的应用。`;
}

export function clampFloatingKbRect(rect, viewportW = 1280, viewportH = 800) {
  const vw = Math.max(KB_FLOAT_MIN_W + KB_FLOAT_MARGIN * 2, Number(viewportW) || 1280);
  const vh = Math.max(KB_FLOAT_MIN_H + KB_FLOAT_MARGIN * 2, Number(viewportH) || 800);
  const maxW = Math.max(KB_FLOAT_MIN_W, vw - KB_FLOAT_MARGIN * 2);
  const maxH = Math.max(KB_FLOAT_MIN_H, vh - KB_FLOAT_MARGIN * 2);
  const width = Math.round(Math.min(maxW, Math.max(KB_FLOAT_MIN_W, Number(rect?.width) || 460)));
  const height = Math.round(Math.min(maxH, Math.max(KB_FLOAT_MIN_H, Number(rect?.height) || 620)));
  const maxX = Math.max(KB_FLOAT_MARGIN, vw - width - KB_FLOAT_MARGIN);
  const maxY = Math.max(KB_FLOAT_MARGIN, vh - height - KB_FLOAT_MARGIN);
  const x = Math.round(Math.min(maxX, Math.max(KB_FLOAT_MARGIN, Number(rect?.x) ?? 20)));
  const y = Math.round(Math.min(maxY, Math.max(KB_FLOAT_MARGIN, Number(rect?.y) ?? 64)));
  return { x, y, width, height };
}

export function computeDefaultFloatingKbRect(viewportW = 1280, viewportH = 800) {
  const vw = Number(viewportW) || 1280;
  const vh = Number(viewportH) || 800;
  const width = Math.min(540, Math.max(KB_FLOAT_MIN_W, Math.round(vw * 0.44)));
  const height = Math.min(760, Math.max(KB_FLOAT_MIN_H, Math.round(vh * 0.80)));
  const x = 20;
  const y = Math.max(KB_FLOAT_MARGIN, Math.round((vh - height) / 2));
  return clampFloatingKbRect({ x, y, width, height }, vw, vh);
}

export function snapFloatingKbRect(rect, side, viewportW = 1280, viewportH = 800) {
  const cur = clampFloatingKbRect(rect, viewportW, viewportH);
  const targetX = side === 'right' ? (Number(viewportW) || 1280) - cur.width - 20 : 20;
  return clampFloatingKbRect({ ...cur, x: targetX }, viewportW, viewportH);
}

export function computeResizedFloatingKbRect(startRect, dir, dx, dy, viewportW = 1280, viewportH = 800) {
  const vw = Number(viewportW) || 1280;
  const vh = Number(viewportH) || 800;
  let { x, y, width, height } = startRect;
  const d = String(dir || '');

  if (d.includes('e')) {
    width = startRect.width + dx;
  }
  if (d.includes('s')) {
    height = startRect.height + dy;
  }
  if (d.includes('w')) {
    const rightEdge = startRect.x + startRect.width;
    const nextW = Math.max(KB_FLOAT_MIN_W, startRect.width - dx);
    width = nextW;
    x = rightEdge - nextW;
  }
  if (d.includes('n')) {
    const bottomEdge = startRect.y + startRect.height;
    const nextH = Math.max(KB_FLOAT_MIN_H, startRect.height - dy);
    height = nextH;
    y = bottomEdge - nextH;
  }

  return clampFloatingKbRect({ x, y, width, height }, vw, vh);
}

export function loadSavedKbFloatRect(storage, viewportW = 1280, viewportH = 800) {
  const fallback = computeDefaultFloatingKbRect(viewportW, viewportH);
  if (!storage || typeof storage.getItem !== 'function') return fallback;
  try {
    const raw = storage.getItem(KB_FLOAT_RECT_LS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.x !== 'number' ||
      typeof parsed.y !== 'number' ||
      typeof parsed.width !== 'number' ||
      typeof parsed.height !== 'number'
    ) {
      return fallback;
    }
    return clampFloatingKbRect(parsed, viewportW, viewportH);
  } catch {
    return fallback;
  }
}

export function saveKbFloatRect(storage, rect) {
  if (!storage || typeof storage.setItem !== 'function' || !rect) return;
  try {
    storage.setItem(
      KB_FLOAT_RECT_LS_KEY,
      JSON.stringify({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      })
    );
  } catch {
    // 忽略隐私模式或配额限制
  }
}

export function buildKbExcerptHtml(markdownReply, { question = '' } = {}) {
  const withoutImages = String(markdownReply || '')
    .replace(/\r\n?/g, '\n')
    .replace(KB_TRAILING_IMAGES_RE, '')
    .trim();
  if (!withoutImages) return { html: '', text: '' };

  const clipped = clipText(withoutImages, 1400);
  const lines = clipped.split('\n');
  const htmlParts = [];

  const cleanQ = clipText(question, 40);
  const headerText = cleanQ ? `【知识库摘录 · ${escapeHtml(cleanQ)}】` : '【知识库摘录】';
  htmlParts.push(`<div><b>${headerText}</b></div>`);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^-{3,}$/.test(trimmed)) continue;
    const stripped = trimmed.replace(/^#{1,6}\s+/, '');
    const safeLine = escapeHtml(stripped).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    htmlParts.push(`<div>${safeLine}</div>`);
  }

  const html = sanitizeSolutionHtml(htmlParts.join(''));
  const text = solutionHtmlToPlainText(html);
  return { html, text };
}
