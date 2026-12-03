/**
 * AI 解题思路（summary）结构化解析与历史长段智能分段工具。
 *
 * 兼容两类数据：
 * 1. 新版 Prompt 输出的「思路 + 1.2.3.分步 + 结论」（支持多问分区与嵌套分类讨论）；
 * 2. 题库中已有的历史大段文本（无损拆分多问、内嵌 ①②③、推理长段，不修改原始数据）。
 */

const CIRCLED_NUM_RE = /[\u2460-\u2469]/g; // ①..⑩
const PARENS_SUBQ_RE =
  /^[（(]\s*(\d+)\s*[）)]\s*(?:(i{1,3}|iv|v|I{1,3}|IV|V)(?=[\s：:.、,，]|$)|([\u2460-\u2469]))?\s*(?:[：:.、]\s*)?(.*)$/;
const CN_SUBQ_RE = /^(第\s*[（(]?\s*[一二三四五六七八九十\d]+\s*[）)]?\s*问)\s*(?:[：:.、]\s*)?(.*)$/;

const IDEA_LINE_RE =
  /^(?:\*\*)?(?:思路|解题思路|核心思路|突破口)(?:\*\*)?\s*[：:]\s*(.+)$|^【(?:思路|解题思路|核心思路)】\s*(.+)$/;
const CONCLUSION_LINE_RE =
  /^(?:\*\*)?(?:结论|最终结论|答案|答)(?:\*\*)?\s*[：:]\s*(.+)$|^【(?:结论|答案)】\s*(.+)$/;

const NUMBERED_STEP_RE = /^(\d+)\.(?!\d)\s*(.+)$|^(\d+)\s*[、．]\s*(.+)$/;
const CN_STEP_RE = /^(第[一二三四五六七八九十\d]+步)\s*[：:，,、]?\s*(.+)$/;
const CIRCLED_STEP_RE = /^([\u2460-\u2469])\s*(.+)$/;
const BULLET_LINE_RE = /^\s*[-•*]\s+(.+)$/;

const TRANSITION_START_RE =
  /^(?:因为|由于|由[第图题意\d]|又|再|取|过|作|连接|设|记|令|于是|因此|所以|故|从而|进而|将|把|代入|综上|当|若|如果|另一方面|同理|两[灯物]|只闭合)/;
const CONCLUSION_TAIL_RE = /^(?:因此|所以|故|综上|答|第\s*\d+\s*题选)/;

/**
 * 统一换行符并将 \(...\) / \[...\] LaTeX 定界符转换为 remark-math 兼容的 $...$ / $$...$$。
 */
export function normalizeMathDelimiters(text) {
  if (!text) return '';
  let out = String(text).replace(/\r\n?/g, '\n');
  out = out.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => {
    const trimmed = inner.trim();
    return trimmed ? `$$${trimmed}$$` : '';
  });
  out = out.replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => {
    const trimmed = inner.trim();
    return trimmed ? `$${trimmed}$` : '';
  });
  return out;
}

/**
 * 判断步骤编号是否为圈号（①..⑩），用于子项视觉区分与缩进。
 */
export function isCircledStepNum(num) {
  return typeof num === 'string' && /^[\u2460-\u2469]$/.test(num.trim());
}

const CIRCLED_REF_PREFIX_RE = /(?:判断|结论|选项|故|因此|所以|由|第|选|中|和|与|及|或|为|是)$/;
const CIRCLED_TRUTH_TAIL_RE = /^\s*(?:正确|错误|成立|不成立|不对|对|错|均|都)(?:[，。；、,.;\s]|$)/;

function isValidCircledStepStart(line, idx) {
  // 排除未闭合加粗标记（如 **判断①**）内部的圈号
  const boldMarkers = (line.slice(0, idx).match(/\*\*/g) || []).length;
  if (boldMarkers % 2 === 1) return false;

  if (idx > 0 && !/[\s：:；;。，,）)]/.test(line[idx - 1])) {
    return false;
  }

  const prefixBefore = line.slice(0, idx).replace(/[\s：:]+$/, '');
  if (CIRCLED_REF_PREFIX_RE.test(prefixBefore)) {
    return false;
  }

  const after = line.slice(idx + 1);
  if (!after) return false;
  if (/^[\u2460-\u2469）)】*]/.test(after)) return false;
  if (/^\s*[、和与及或]/.test(after)) return false;
  if (CIRCLED_TRUTH_TAIL_RE.test(after)) return false;

  return true;
}

/**
 * 将同段内嵌的 ① ② ③（>= 2 个连续递增步骤标记）拆成独立换行步骤。
 * 跳过已有步骤编号/思路/结论行及正文引用（如 `2. **判断①**：…故①正确。`、`结论：①③④`）。
 */
export function expandInlineCircledSteps(text) {
  if (!text) return '';
  const matches = text.match(CIRCLED_NUM_RE);
  if (!matches || matches.length < 2) return text;
  // 若这些圈号已经各自在行首，则无需再拆
  const lines = text.split('\n');
  const linesWithLeadingCircled = lines.filter((l) => /^\s*[\u2460-\u2469]/.test(l)).length;
  if (linesWithLeadingCircled >= matches.length) return text;

  const outLines = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      !trimmed ||
      NUMBERED_STEP_RE.test(trimmed) ||
      CN_STEP_RE.test(trimmed) ||
      IDEA_LINE_RE.test(trimmed) ||
      CONCLUSION_LINE_RE.test(trimmed)
    ) {
      outLines.push(line);
      continue;
    }

    const candidates = [];
    for (const m of line.matchAll(/[\u2460-\u2469]/g)) {
      const idx = m.index ?? -1;
      if (idx < 0) continue;
      if (!isValidCircledStepStart(line, idx)) continue;
      const val = m[0].charCodeAt(0) - 0x2460 + 1;
      candidates.push({ idx, val });
    }

    const isSequentialFromOne =
      candidates.length >= 2 && candidates.every((c, i) => c.val === i + 1);

    if (!isSequentialFromOne) {
      outLines.push(line);
      continue;
    }

    const stepSegments = candidates.map((c, i) => {
      const end = i + 1 < candidates.length ? candidates[i + 1].idx : line.length;
      return line.slice(c.idx, end).trim();
    });

    if (stepSegments.some((seg) => seg.length < 4)) {
      outLines.push(line);
      continue;
    }

    const splitIndices =
      candidates[0].idx > 0 ? [0, ...candidates.map((c) => c.idx)] : candidates.map((c) => c.idx);
    const parts = splitIndices
      .map((start, i) => {
        const end = i + 1 < splitIndices.length ? splitIndices[i + 1] : line.length;
        return line.slice(start, end).trim();
      })
      .filter(Boolean);

    outLines.push(...parts);
  }
  return outLines.join('\n');
}

/**
 * 将一段无换行的长段落按句号/分号（保护括号与 $...$ 公式内部不被切断）拆分。
 */
function splitSentencesProtectSpans(text) {
  const sentences = [];
  let start = 0;
  let parenDepth = 0;
  let inDollar = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '$' && text[i - 1] !== '\\') {
      inDollar = !inDollar;
    } else if (!inDollar) {
      if (ch === '(' || ch === '（') {
        parenDepth += 1;
      } else if ((ch === ')' || ch === '）') && parenDepth > 0) {
        parenDepth -= 1;
      } else if (parenDepth === 0 && (ch === '。' || ch === '；')) {
        const seg = text.slice(start, i + 1).trim();
        if (seg) sentences.push(seg);
        start = i + 1;
      }
    }
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/**
 * 对历史超长无换行段落做零 Token 智能拆段，保持全文一字不丢。
 */
export function autoSegmentLegacyParagraph(text) {
  const trimmed = (text || '').trim();
  if (!trimmed || trimmed.length <= 110 || trimmed.includes('\n')) {
    return trimmed ? [trimmed] : [];
  }

  const sentences = splitSentencesProtectSpans(trimmed);
  if (sentences.length <= 2) return [trimmed];

  const chunks = [];
  let current = '';

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }
    const shouldBreak =
      (current.length >= 45 && TRANSITION_START_RE.test(sentence)) ||
      current.length >= 105;

    if (shouldBreak) {
      chunks.push(current);
      current = sentence;
    } else {
      current = `${current} ${sentence}`;
    }
  }
  if (current) chunks.push(current);

  // 避免末尾留下非结论性质的超短尾巴（< 25 字）
  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1];
    if (last.length < 25 && !CONCLUSION_TAIL_RE.test(last)) {
      chunks[chunks.length - 2] = `${chunks[chunks.length - 2]} ${last}`;
      chunks.pop();
    }
  }

  return chunks;
}

function matchSubQuestionHeader(line) {
  const mCn = line.match(CN_SUBQ_RE);
  if (mCn) {
    return { label: mCn[1].replace(/\s+/g, ''), rest: (mCn[2] || '').trim() };
  }
  const mParen = line.match(PARENS_SUBQ_RE);
  if (mParen) {
    const num = mParen[1];
    const roman = mParen[2] || '';
    const circled = mParen[3] || '';
    const rest = (mParen[4] || '').trim();
    // 若同一行在 (1) ① 之后还紧跟 ② 等多个圈号，说明是 "(1)" 下的同行内嵌步骤而非 "(1)①" 子问标题
    if (circled && /[\u2460-\u2469]/.test(rest)) {
      const restWithCircled = line.replace(/^[（(]\s*\d+\s*[）)]\s*/, '').trim();
      if (/^[=+\-*/×÷^<>]/.test(restWithCircled)) return null;
      return { label: `(${num})`, rest: restWithCircled };
    }
    const sub = roman || circled;
    // 排除像 "(2) + 3 = 5" 这类数学算式开头
    if (/^[=+\-*/×÷^<>]/.test(rest)) return null;
    return { label: `(${num})${sub}`, rest };
  }
  return null;
}

/**
 * 按小问编号（如 (1) / (2) / (2)i / 第一问）拆分 summary。
 */
export function splitSummarySections(rawText) {
  const normalized = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const sections = [];
  let currentLabel = null;
  let currentLines = [];
  let prevBlank = true;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    const isStart = i === 0;
    const inMultiMode = sections.length > 0 || currentLabel !== null;

    if (line && (isStart || prevBlank || inMultiMode)) {
      const hit = matchSubQuestionHeader(line);
      // 首次匹配如果在全文开头或空行之后且合理，才切分为小问
      if (hit && (isStart || prevBlank || inMultiMode)) {
        const hasPriorContent = currentLines.some((l) => l.trim().length > 0);
        if (currentLabel !== null || hasPriorContent) {
          sections.push({
            label: currentLabel,
            body: currentLines.join('\n').trim(),
          });
        }
        currentLabel = hit.label;
        currentLines = hit.rest ? [hit.rest] : [];
        prevBlank = false;
        continue;
      }
    }

    if (
      currentLabel &&
      /^\(\d+\)$/.test(currentLabel) &&
      currentLines.every((l) => !l.trim()) &&
      /^[\u2460-\u2469]$/.test(line)
    ) {
      currentLabel = `${currentLabel}${line}`;
      prevBlank = false;
      continue;
    }

    currentLines.push(lines[i]);
    prevBlank = line === '';
  }

  if (currentLabel !== null || currentLines.some((l) => l.trim().length > 0)) {
    sections.push({
      label: currentLabel,
      body: currentLines.join('\n').trim(),
    });
  }

  // 若只有一个 section 且无编号，保持 label=null
  return sections.filter((s) => s.label !== null || s.body.length > 0);
}

function extractStepTitleAndBody(rest) {
  const trimmed = (rest || '').trim();
  const boldMatch = trimmed.match(/^\*\*([^*]{1,28})\*\*\s*[：:]\s*(.*)$/);
  if (boldMatch) {
    return { title: boldMatch[1].trim(), text: boldMatch[2].trim() };
  }
  // 仅允许纯中文/描述短语作为无加粗小标题，避开 P1:P2=5:6、y=ax+b 等含字母/数字的公式
  const plainMatch = trimmed.match(
    /^([^\s：:，。；,.;=<>+*/()（）A-Za-z0-9]{2,16})[：:]\s*(.*)$/
  );
  if (plainMatch) {
    return { title: plainMatch[1].trim(), text: plainMatch[2].trim() };
  }
  return { title: null, text: trimmed };
}

function matchStepLine(line) {
  const mNum = line.match(NUMBERED_STEP_RE);
  if (mNum) {
    const num = mNum[1] || mNum[3];
    const rest = mNum[2] || mNum[4];
    const { title, text } = extractStepTitleAndBody(rest);
    return { num, title, text };
  }
  const mCn = line.match(CN_STEP_RE);
  if (mCn) {
    const { title, text } = extractStepTitleAndBody(mCn[2]);
    return { num: mCn[1], title, text };
  }
  const mCircled = line.match(CIRCLED_STEP_RE);
  if (mCircled) {
    const { title, text } = extractStepTitleAndBody(mCircled[2]);
    return { num: mCircled[1], title, text };
  }
  return null;
}

/**
 * 将单个小问（或单问）正文解析为思路、步骤、结论与普通段落块。
 */
export function parseSectionBlocks(body) {
  const raw = String(body || '').trim();
  if (!raw) return [];

  // 预先展开同一行内嵌的 ①②③
  const expanded = expandInlineCircledSteps(raw);
  const lines = expanded.split('\n');

  const rawBlocks = [];
  let paraLines = [];
  let currentStep = null;

  const flushParagraph = () => {
    if (paraLines.length === 0) return;
    const text = paraLines.join('\n').trim();
    if (text) rawBlocks.push({ type: 'paragraph', text });
    paraLines = [];
  };

  const flushStep = () => {
    if (!currentStep) return;
    rawBlocks.push(currentStep);
    currentStep = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushStep();
      flushParagraph();
      continue;
    }

    const mIdea = trimmed.match(IDEA_LINE_RE);
    if (mIdea) {
      flushStep();
      flushParagraph();
      rawBlocks.push({ type: 'idea', text: (mIdea[1] || mIdea[2]).trim() });
      continue;
    }

    const mConclusion = trimmed.match(CONCLUSION_LINE_RE);
    if (mConclusion) {
      flushStep();
      flushParagraph();
      rawBlocks.push({
        type: 'conclusion',
        text: (mConclusion[1] || mConclusion[2]).trim(),
      });
      continue;
    }

    const stepHit = matchStepLine(trimmed);
    if (stepHit) {
      flushStep();
      flushParagraph();
      currentStep = {
        type: 'step',
        num: stepHit.num,
        title: stepHit.title,
        text: stepHit.text,
      };
      continue;
    }

    if (currentStep) {
      // 分类讨论子项（- 情况 1：...）或缩进续行归入当前步骤
      const bulletMatch = rawLine.match(BULLET_LINE_RE);
      const nextPiece = bulletMatch ? `- ${bulletMatch[1].trim()}` : trimmed;
      currentStep.text = currentStep.text ? `${currentStep.text}\n${nextPiece}` : nextPiece;
      continue;
    }

    paraLines.push(trimmed);
  }

  flushStep();
  flushParagraph();

  // 对无显式步骤的历史大段文本执行零 Token 智能分段
  const hasExplicitSteps = rawBlocks.some((b) => b.type === 'step');
  if (hasExplicitSteps) return rawBlocks;

  const finalBlocks = [];
  for (const block of rawBlocks) {
    if (
      block.type === 'paragraph' &&
      !block.text.includes('\n') &&
      block.text.length > 110
    ) {
      const segments = autoSegmentLegacyParagraph(block.text);
      for (const seg of segments) {
        finalBlocks.push({ type: 'paragraph', text: seg });
      }
    } else {
      finalBlocks.push(block);
    }
  }
  return finalBlocks;
}

/**
 * 解析整段 AI 解题思路为结构化分区与块列表。
 */
export function parseSummary(rawText) {
  const sections = splitSummarySections(rawText).map((sec) => ({
    label: sec.label,
    blocks: parseSectionBlocks(sec.body),
  }));

  return {
    sections,
    hasMultipleQuestions: sections.length > 1 || sections.some((s) => s.label !== null),
  };
}
