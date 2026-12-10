/**
 * 知识库回答（Markdown -> HAST）结构化视觉增强插件。
 *
 * 挂接在 rehypeKatex 之后，对 KaTeX 与 GFM 表格渲染完毕的 HAST 树做无损结构分组：
 * 1. 顶层 <hr>（---）分隔的大模块包裹为独立 <section class="kb-sec-card"> 卡片；
 * 2. 识别卡片首行纯加粗章节标题（如 **例 3（...）**），标记 .kb-sec-title；
 * 3. 提取以 ①..⑩ 开头的子项为 .kb-subitem-badge，并把紧随其后的连续推导段落归组进 .kb-subitem-body；
 * 4. 识别 ⚠️ 陷阱 / 💡 提示 / **总结结论** / （见第...）出处注；
 * 5. 支持 <ol start="N"> 与 CSS counter-reset: kb-ol 对齐自定义起始序号。
 */

const CIRCLED_LEADING_RE = /^\s*([\u2460-\u2469])([\s\S]*)$/;
const FALSE_CIRCLED_FOLLOW_RE = /^[\u2460-\u2469）)】*]/;
const FALSE_CIRCLED_CONJ_RE = /^\s*[、和与及或]/;
const FALSE_CIRCLED_VERDICT_RE = /^\s*(?:正确|错误|成立|不成立|不对|对|错|均|都)(?:[，。；、,.;\s]|$)/;

const WARN_CALLOUT_RE = /^(?:⚠️|⚠)\s*|^(?:【(?:陷阱|注意|易错点?)】|(?:陷阱|注意|易错点?)\s*[：:])/;
const TIP_CALLOUT_RE = /^(?:💡|📌)\s*|^(?:【(?:提示|思路|核心思路|方法总结|小结)】|(?:提示|思路|核心思路|方法总结|小结)\s*[：:])/;
const CONCL_PREFIX_RE = /^(?:✅\s*)?(?:【(?:结论|总结|答案|最终答案)】|(?:结论|总结|综上|答案|最终答案)\s*[：:])/;
const CONCL_BOLD_HINT_RE = /(?:选\s*[A-Da-d]|全对|全错|正确|错误|结论|综上|答案|因此|所以|故)/;
const SOURCE_NOTE_RE = /^[（(]\s*见(?:第|《)/;

const SUBITEM_BREAK_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'blockquote',
  'table',
  'pre',
  'ul',
  'ol',
  'section',
]);

export function isElement(node, tagName) {
  return Boolean(
    node &&
      node.type === 'element' &&
      (!tagName || node.tagName === tagName)
  );
}

export function isWhitespaceNode(node) {
  return Boolean(node && node.type === 'text' && !String(node.value || '').trim());
}

export function getClassList(node) {
  const raw = node && node.properties && node.properties.className;
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') return raw.split(/\s+/).filter(Boolean);
  return [];
}

export function hasClass(node, cls) {
  return getClassList(node).includes(cls);
}

export function addClass(node, cls) {
  if (!isElement(node) || !cls) return node;
  if (!node.properties) node.properties = {};
  const list = getClassList(node).slice();
  if (!list.includes(cls)) list.push(cls);
  node.properties.className = list;
  return node;
}

export function extractPlainText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.value || '';
  if (isElement(node)) {
    // 跳过 KaTeX 辅助读屏节点，避免数学文本被重复拼接
    if (hasClass(node, 'katex-mathml')) return '';
    if (node.tagName === 'br') return '\n';
    if (!Array.isArray(node.children)) return '';
    return node.children.map(extractPlainText).join('');
  }
  if (Array.isArray(node.children)) {
    return node.children.map(extractPlainText).join('');
  }
  return '';
}

export function isPureStrongParagraph(node) {
  if (!isElement(node, 'p') || !Array.isArray(node.children)) return false;
  const meaningful = node.children.filter((c) => !isWhitespaceNode(c));
  if (meaningful.length === 0) return false;
  return meaningful.every((c) => isElement(c, 'strong') || isElement(c, 'b'));
}

function isValidCircledTail(restText, hasNextSibling) {
  if (FALSE_CIRCLED_FOLLOW_RE.test(restText)) return false;
  if (FALSE_CIRCLED_CONJ_RE.test(restText)) return false;
  if (FALSE_CIRCLED_VERDICT_RE.test(restText)) return false;
  if (!restText.trim() && !hasNextSibling) return false;
  return true;
}

/**
 * 若 <p> 以 ①..⑩ 子项编号开头（非 ①③④ / ①正确 等正文引用），
 * 剥离圈号并返回对应字符；否则返回 null（不修改原节点）。
 */
export function extractLeadingCircledNum(pNode) {
  if (!isElement(pNode, 'p') || !Array.isArray(pNode.children)) return null;
  const firstIdx = pNode.children.findIndex((c) => !isWhitespaceNode(c));
  if (firstIdx < 0) return null;

  const firstChild = pNode.children[firstIdx];
  const hasFollowingInP = pNode.children
    .slice(firstIdx + 1)
    .some((c) => !isWhitespaceNode(c));

  if (firstChild.type === 'text') {
    const m = String(firstChild.value || '').match(CIRCLED_LEADING_RE);
    if (!m) return null;
    const [, glyph, restText] = m;
    if (!isValidCircledTail(restText, hasFollowingInP)) return null;

    const trimmedRest = restText.replace(/^\s+/, '');
    if (trimmedRest) {
      firstChild.value = trimmedRest;
    } else {
      pNode.children.splice(firstIdx, 1);
      while (firstIdx > 0 && isWhitespaceNode(pNode.children[0])) {
        pNode.children.shift();
      }
    }
    return glyph;
  }

  if (
    (isElement(firstChild, 'strong') || isElement(firstChild, 'b')) &&
    Array.isArray(firstChild.children)
  ) {
    const innerIdx = firstChild.children.findIndex((c) => !isWhitespaceNode(c));
    if (innerIdx < 0) return null;
    const innerFirst = firstChild.children[innerIdx];
    if (innerFirst.type !== 'text') return null;

    const m = String(innerFirst.value || '').match(CIRCLED_LEADING_RE);
    if (!m) return null;
    const [, glyph, restText] = m;
    const hasInnerSibling = firstChild.children
      .slice(innerIdx + 1)
      .some((c) => !isWhitespaceNode(c));
    if (!isValidCircledTail(restText, hasInnerSibling || hasFollowingInP)) return null;

    const trimmedRest = restText.replace(/^\s+/, '');
    if (trimmedRest) {
      innerFirst.value = trimmedRest;
    } else {
      firstChild.children.splice(innerIdx, 1);
      const stillHasContent = firstChild.children.some((c) => !isWhitespaceNode(c));
      if (!stillHasContent) {
        pNode.children.splice(firstIdx, 1);
        const nextNode = pNode.children[firstIdx];
        if (nextNode && nextNode.type === 'text') {
          nextNode.value = nextNode.value.replace(/^\s+/, '');
          if (!nextNode.value) pNode.children.splice(firstIdx, 1);
        }
      }
    }
    return glyph;
  }

  return null;
}

export function classifyCalloutParagraph(node, { isFirstInSection = false } = {}) {
  if (!isElement(node, 'p')) return null;
  const text = extractPlainText(node).trim();
  if (!text) return null;

  if (WARN_CALLOUT_RE.test(text)) return 'warn';
  if (TIP_CALLOUT_RE.test(text)) return 'tip';
  if (CONCL_PREFIX_RE.test(text)) return 'concl';
  if (!isFirstInSection && isPureStrongParagraph(node) && CONCL_BOLD_HINT_RE.test(text)) {
    return 'concl';
  }
  return null;
}

function applyOlStartCounter(node) {
  if (!isElement(node)) return;
  if (node.tagName === 'ol') {
    const startRaw = node.properties && node.properties.start;
    const start = Number(startRaw);
    if (Number.isFinite(start) && start > 1) {
      if (!node.properties) node.properties = {};
      const existing = typeof node.properties.style === 'string' ? node.properties.style.trim() : '';
      const resetRule = `counter-reset: kb-ol ${start - 1}`;
      node.properties.style = existing ? `${existing.replace(/;+$/, '')}; ${resetRule}` : resetRule;
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      applyOlStartCounter(child);
    }
  }
}

export function transformSectionNodes(nodes, { inCard = false } = {}) {
  const meaningful = (nodes || []).filter((n) => !isWhitespaceNode(n));
  if (meaningful.length === 0) return [];

  for (const node of meaningful) {
    applyOlStartCounter(node);
  }

  // Pass A：独立卡片首行若为纯加粗标题（且非警告/提示语），标记 .kb-sec-title
  if (inCard && meaningful.length >= 2) {
    const first = meaningful[0];
    if (isPureStrongParagraph(first)) {
      const firstText = extractPlainText(first).trim();
      if (
        firstText &&
        !WARN_CALLOUT_RE.test(firstText) &&
        !TIP_CALLOUT_RE.test(firstText) &&
        !CONCL_PREFIX_RE.test(firstText)
      ) {
        addClass(first, 'kb-sec-title');
      }
    }
  }

  // Pass B：归组 ①..⑩ 分点推导，并标注提示/结论/出处注
  const out = [];
  let currentSub = null;

  const flushSub = () => {
    if (!currentSub) return;
    out.push(currentSub);
    currentSub = null;
  };

  for (let i = 0; i < meaningful.length; i += 1) {
    const node = meaningful[i];
    const isSecTitle = hasClass(node, 'kb-sec-title');

    if (isElement(node, 'p') && !isSecTitle) {
      const glyph = extractLeadingCircledNum(node);
      if (glyph) {
        flushSub();
        currentSub = {
          type: 'element',
          tagName: 'div',
          properties: { className: ['kb-subitem'] },
          children: [
            {
              type: 'element',
              tagName: 'span',
              properties: { className: ['kb-subitem-badge'] },
              children: [{ type: 'text', value: glyph }],
            },
            {
              type: 'element',
              tagName: 'div',
              properties: { className: ['kb-subitem-body'] },
              children: [node],
            },
          ],
        };
        continue;
      }

      const calloutKind = classifyCalloutParagraph(node, { isFirstInSection: i === 0 });
      if (calloutKind) {
        flushSub();
        addClass(node, `kb-callout-${calloutKind}`);
        out.push(node);
        continue;
      }

      if (SOURCE_NOTE_RE.test(extractPlainText(node).trim())) {
        addClass(node, 'kb-source-note');
      }

      if (currentSub) {
        // 遇到独立加粗非出处行，视作下一节引子或小结，先收口当前子项
        if (isPureStrongParagraph(node) && !hasClass(node, 'kb-source-note')) {
          flushSub();
          out.push(node);
        } else {
          currentSub.children[1].children.push(node);
        }
        continue;
      }

      out.push(node);
      continue;
    }

    if (currentSub) {
      // 块级公式 div（remark-math + rehype-katex 生成 .math-display / .katex-display）归入当前子项正文
      if (isElement(node, 'div') && !SUBITEM_BREAK_TAGS.has(node.tagName)) {
        currentSub.children[1].children.push(node);
        continue;
      }
      flushSub();
    }

    out.push(node);
  }

  flushSub();
  return out;
}

/**
 * Rehype 插件入口：在 rehypeKatex 之后运行。
 */
export function rehypeKbStructure() {
  return (tree) => {
    if (!tree || !Array.isArray(tree.children)) return tree;

    const hasTopHr = tree.children.some((n) => isElement(n, 'hr'));
    if (!hasTopHr) {
      tree.children = transformSectionNodes(tree.children, { inCard: false });
      return tree;
    }

    const chunks = [];
    let currentChunk = [];
    for (const child of tree.children) {
      if (isElement(child, 'hr')) {
        chunks.push(currentChunk);
        currentChunk = [];
      } else {
        currentChunk.push(child);
      }
    }
    chunks.push(currentChunk);

    const nonEmptyChunks = chunks.filter((chunk) =>
      chunk.some((n) => !isWhitespaceNode(n))
    );

    if (nonEmptyChunks.length === 0) {
      tree.children = [];
      return tree;
    }

    tree.children = nonEmptyChunks.map((chunk) => ({
      type: 'element',
      tagName: 'section',
      properties: { className: ['kb-sec-card'] },
      children: transformSectionNodes(chunk, { inCard: true }),
    }));

    return tree;
  };
}
