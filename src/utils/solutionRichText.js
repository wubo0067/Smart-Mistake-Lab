/**
 * 「我的解答」富文本编辑、安全白名单净化与纯文本兼容转换工具。
 *
 * 保持后端 JSON 结构向后兼容：{ text, html, images }
 * - 历史仅含 text 的数据通过 plainTextToSolutionHtml 无损渲染；
 * - 富文本内容经 sanitizeSolutionHtml 白名单净化后入库，仅保留安全的加粗、强调色与荧光黄高亮。
 */

export const SOLUTION_DEFAULT_COLOR = '#253654';
export const SOLUTION_HIGHLIGHT_BG = '#FFF0A8';

export const SOLUTION_TEXT_COLORS = [
  { key: 'default', label: '默认墨色', hex: '#253654' },
  { key: 'red', label: '易错红', hex: '#C74B4B' },
  { key: 'orange', label: '重点橙', hex: '#C96A1B' },
  { key: 'blue', label: '思路蓝', hex: '#2563EB' },
  { key: 'green', label: '掌握绿', hex: '#1F7A6B' },
];

const ALLOWED_PAIRED_TAGS = new Set(['b', 'strong', 'span', 'mark', 'div', 'p']);

/**
 * 将常见 CSS 颜色值规整为大写 #RRGGBB；透明或非法值返回空串。
 */
export function normalizeColorHex(rawColor) {
  if (!rawColor) return '';
  const s = String(rawColor).trim();
  if (!s || /^transparent$/i.test(s)) return '';

  const hex6 = s.match(/^#([0-9a-f]{6})$/i);
  if (hex6) return `#${hex6[1].toUpperCase()}`;

  const hex3 = s.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (hex3) {
    return `#${hex3[1]}${hex3[1]}${hex3[2]}${hex3[2]}${hex3[3]}${hex3[3]}`.toUpperCase();
  }

  const rgb = s.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+)\s*)?\)$/i);
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) <= 0) return '';
    const r = Math.min(255, Math.max(0, Number(rgb[1])));
    const g = Math.min(255, Math.max(0, Number(rgb[2])));
    const b = Math.min(255, Math.max(0, Number(rgb[3])));
    const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  return '';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeBasicEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&');
}

export function plainTextToSolutionHtml(text) {
  if (!text) return '';
  return escapeHtml(String(text).replace(/\r\n?/g, '\n')).replace(/\n/g, '<br>');
}

function extractAttrValue(attrText, attrName) {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = String(attrText || '').match(re);
  if (!m) return '';
  return m[1] ?? m[2] ?? m[3] ?? '';
}

function sanitizeInlineStyle(rawStyle) {
  if (!rawStyle) return '';
  const rules = String(rawStyle).split(';');
  let colorHex = '';
  let bgHex = '';
  let boldWeight = false;

  for (const rule of rules) {
    const colonIdx = rule.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = rule.slice(0, colonIdx).trim().toLowerCase();
    const val = rule.slice(colonIdx + 1).replace(/!important/gi, '').trim();
    if (!val) continue;

    if (prop === 'color') {
      const normalized = normalizeColorHex(val);
      if (normalized) colorHex = normalized;
    } else if (prop === 'background-color' || prop === 'background') {
      const normalized = normalizeColorHex(val);
      if (normalized === SOLUTION_HIGHLIGHT_BG) bgHex = normalized;
    } else if (prop === 'font-weight') {
      const num = Number(val);
      if (/^(bold|bolder)$/i.test(val) || (Number.isFinite(num) && num >= 600)) {
        boldWeight = true;
      }
    }
  }

  const out = [];
  if (colorHex) out.push(`color: ${colorHex}`);
  if (bgHex) out.push(`background-color: ${bgHex}`);
  if (boldWeight) out.push('font-weight: 700');
  return out.join('; ');
}

/**
 * 将 HTML 提取为带换行的纯文本，兼容 Chrome/Firefox/Edge contentEditable 的 <div>/<br> 结构。
 */
export function solutionHtmlToPlainText(html) {
  if (!html) return '';
  let out = String(html);
  // 空行块 <div><br></div> / <p><br></p> 先规整为空块，避免转出双换行
  out = out.replace(/<(div|p)(?:\s[^>]*)?>\s*<br\s*\/?>\s*<\/\1>/gi, '<$1></$1>');
  out = out.replace(/<br\s*\/?>/gi, '\n');
  // 除首个位置外的块起始标签视为换行分隔，闭合块标签直接剥除
  out = out.replace(/<(?:div|p)(?:\s[^>]*)?>/gi, (match, offset) => (offset === 0 ? '' : '\n'));
  out = out.replace(/<\/(?:div|p)>/gi, '');
  out = out.replace(/<[^>]+>/g, '');
  return decodeBasicEntities(out);
}

/**
 * 对用户解答 HTML 做严格白名单净化，剔除脚本与外部复制带来的杂乱样式。
 */
export function sanitizeSolutionHtml(rawHtml) {
  if (!rawHtml) return '';
  let cleaned = String(rawHtml)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const stack = [];
  cleaned = cleaned.replace(/<(\/?)([a-zA-Z0-9]+)([^>]*)>/g, (_, slash, rawTag, rawAttrs) => {
    const tag = rawTag.toLowerCase();
    const isClosing = slash === '/';

    if (tag === 'br') {
      return isClosing ? '' : '<br>';
    }

    if (tag === 'font') {
      if (isClosing) {
        if (stack[stack.length - 1] === 'font') {
          stack.pop();
          return '</span>';
        }
        return '';
      }
      stack.push('font');
      const colorAttr = normalizeColorHex(extractAttrValue(rawAttrs, 'color'));
      const styleColor = sanitizeInlineStyle(extractAttrValue(rawAttrs, 'style'));
      const combinedStyle = styleColor || (colorAttr ? `color: ${colorAttr}` : '');
      return combinedStyle ? `<span style="${combinedStyle}">` : '<span>';
    }

    if (!ALLOWED_PAIRED_TAGS.has(tag)) {
      return '';
    }

    if (isClosing) {
      if (stack[stack.length - 1] === tag) {
        stack.pop();
        return `</${tag}>`;
      }
      const idx = stack.lastIndexOf(tag);
      if (idx !== -1) {
        stack.splice(idx, 1);
        return `</${tag}>`;
      }
      return '';
    }

    stack.push(tag);
    if (tag === 'span') {
      const style = sanitizeInlineStyle(extractAttrValue(rawAttrs, 'style'));
      return style ? `<span style="${style}">` : '<span>';
    }
    if (tag === 'mark') {
      const style = sanitizeInlineStyle(extractAttrValue(rawAttrs, 'style')) || `background-color: ${SOLUTION_HIGHLIGHT_BG}`;
      return `<mark style="${style}">`;
    }
    // b, strong, div, p：剥离全部潜在不安全属性
    return `<${tag}>`;
  });

  if (!solutionHtmlToPlainText(cleaned).trim()) {
    return '';
  }
  return cleaned;
}

export function getInitialSolutionHtml(sol) {
  if (!sol || typeof sol !== 'object') return '';
  const safeHtml = sanitizeSolutionHtml(sol.html || '');
  if (safeHtml) return safeHtml;
  return plainTextToSolutionHtml(sol.text || '');
}

export function serializeSolutionPayload({ text = '', html = '', images = [] } = {}) {
  const safeHtml = sanitizeSolutionHtml(html || '');
  const safeImages = Array.isArray(images) ? images : [];
  return JSON.stringify({
    text: text || '',
    html: safeHtml,
    images: safeImages,
  });
}
