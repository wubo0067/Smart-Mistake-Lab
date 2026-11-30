import { match as pinyinMatch } from 'pinyin-pro';

const EXTRA_PUNCT_MAP = {
  '\u3000': ' ',
  '【': '[',
  '】': ']',
  '、': ',',
  '《': '<',
  '》': '>',
  '“': '"',
  '”': '"',
  '‘': "'",
  '’': "'",
};

/**
 * 1-to-1 character normalization preserving exact string length so
 * matched character indices map directly back to the original tag text.
 */
export function normalizeForSearch(str) {
  if (!str) return '';
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    const code = ch.charCodeAt(0);
    if (ch in EXTRA_PUNCT_MAP) {
      out += EXTRA_PUNCT_MAP[ch];
    } else if (code >= 0xff01 && code <= 0xff5e) {
      const half = String.fromCharCode(code - 0xfee0);
      out += half >= 'A' && half <= 'Z' ? half.toLowerCase() : half;
    } else if (code >= 65 && code <= 90) {
      out += ch.toLowerCase();
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Canonical tag comparison key: strip all whitespace and normalize width/case.
 */
export function canonicalTagKey(str) {
  return normalizeForSearch(String(str ?? '')).replace(/\s+/g, '');
}

/**
 * Split query into normalized, non-empty whitespace-separated tokens.
 */
export function tokenizeQuery(rawQuery) {
  const normalized = normalizeForSearch(String(rawQuery ?? '')).trim();
  if (!normalized) return [];
  return normalized.split(/\s+/).filter(Boolean);
}

/**
 * Deduplicate character indices and merge adjacent ones into [start, end) ranges.
 */
export function mergeIndicesToRanges(indices, maxLen) {
  if (!Array.isArray(indices) || indices.length === 0 || maxLen <= 0) return [];
  const validSorted = Array.from(
    new Set(indices.filter((i) => Number.isInteger(i) && i >= 0 && i < maxLen))
  ).sort((a, b) => a - b);
  if (validSorted.length === 0) return [];

  const ranges = [];
  let start = validSorted[0];
  let end = start + 1;
  for (let i = 1; i < validSorted.length; i += 1) {
    const idx = validSorted[i];
    if (idx === end) {
      end += 1;
    } else {
      ranges.push([start, end]);
      start = idx;
      end = idx + 1;
    }
  }
  ranges.push([start, end]);
  return ranges;
}

function buildRangeIndices(start, length) {
  const indices = [];
  for (let i = 0; i < length; i += 1) {
    indices.push(start + i);
  }
  return indices;
}

/**
 * Match a single normalized token against a normalized tag string.
 * Returns { score, indices } or null if unmatched.
 */
export function matchSingleToken(normTag, token) {
  if (!normTag || !token) return null;

  if (normTag === token) {
    return { score: 100, indices: buildRangeIndices(0, normTag.length) };
  }
  if (normTag.startsWith(token)) {
    return { score: 80, indices: buildRangeIndices(0, token.length) };
  }
  const subIdx = normTag.indexOf(token);
  if (subIdx >= 0) {
    return { score: 60, indices: buildRangeIndices(subIdx, token.length) };
  }

  if (/[a-z]/.test(token)) {
    const continuousMatch = pinyinMatch(normTag, token, { continuous: true });
    if (Array.isArray(continuousMatch) && continuousMatch.length > 0) {
      const score = continuousMatch[0] === 0 ? 45 : 35;
      return { score, indices: continuousMatch };
    }

    if (token.length >= 3) {
      const looseMatch = pinyinMatch(normTag, token, { continuous: false });
      if (Array.isArray(looseMatch) && looseMatch.length > 0) {
        return { score: 20, indices: looseMatch };
      }
    }
  }

  return null;
}

/**
 * Match a tag against a raw search query (AND across space-separated tokens).
 */
export function matchTag(tag, rawQuery) {
  const tokens = tokenizeQuery(rawQuery);
  if (tokens.length === 0) {
    return { matched: true, score: 0, ranges: [] };
  }

  const normTag = normalizeForSearch(tag);
  const allIndices = [];
  let scoreSum = 0;

  for (const token of tokens) {
    const res = matchSingleToken(normTag, token);
    if (!res) {
      return { matched: false, score: 0, ranges: [] };
    }
    scoreSum += res.score;
    allIndices.push(...res.indices);
  }

  let score = scoreSum / tokens.length;
  if (tokens.length > 1) {
    const fullNormQuery = normalizeForSearch(String(rawQuery ?? '')).trim();
    if (fullNormQuery && normTag.includes(fullNormQuery)) {
      score += 10;
    }
  }

  return {
    matched: true,
    score,
    ranges: mergeIndicesToRanges(allIndices, tag.length),
  };
}

/**
 * Filter and sort [tag, count] entries according to rawQuery.
 */
export function filterAndSortTags(allTags, rawQuery) {
  if (!Array.isArray(allTags)) return [];
  const tokens = tokenizeQuery(rawQuery);
  if (tokens.length === 0) {
    return allTags.map(([tag, count]) => ({ tag, count, score: 0, ranges: [] }));
  }

  const matched = [];
  for (const [tag, count] of allTags) {
    const res = matchTag(tag, rawQuery);
    if (res.matched) {
      matched.push({ tag, count, score: res.score, ranges: res.ranges });
    }
  }

  matched.sort(
    (a, b) =>
      b.score - a.score ||
      b.count - a.count ||
      a.tag.localeCompare(b.tag, 'zh-CN')
  );
  return matched;
}

/**
 * Split text into highlighted and plain segments using sorted [start, end) ranges.
 */
export function splitHighlightSegments(text, ranges) {
  if (!text) return [];
  if (!Array.isArray(ranges) || ranges.length === 0) {
    return [{ text, highlight: false }];
  }

  const segments = [];
  let cursor = 0;
  for (const [rawStart, rawEnd] of ranges) {
    const start = Math.max(cursor, Math.min(rawStart, text.length));
    const end = Math.max(start, Math.min(rawEnd, text.length));
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), highlight: false });
    }
    if (end > start) {
      segments.push({ text: text.slice(start, end), highlight: true });
    }
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlight: false });
  }
  return segments;
}
