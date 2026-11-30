import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalTagKey,
  normalizeForSearch,
  tokenizeQuery,
  mergeIndicesToRanges,
  matchTag,
  filterAndSortTags,
  splitHighlightSegments,
} from './tagSearch.js';

const SAMPLE_TAGS = [
  ['勾股定理', 115],
  ['正方形的性质与判定', 46],
  ['二次函数图像与性质', 43],
  ['矩形的性质与判定', 39],
  ['图形的平移与旋转', 34],
  ['相似三角形判定 1：两个角对应相等', 31],
  ['相似三角形判定（AA）', 25],
  ['平行四边形的判定与性质', 22],
  ['相似', 3],
  ['反比例函数 k 的几何意义', 12],
];

test('normalizeForSearch preserves exact length and converts width/case', () => {
  const input = '相似三角形判定（AA）：1　【全等】';
  const normalized = normalizeForSearch(input);
  assert.equal(normalized.length, input.length);
  assert.equal(normalized, '相似三角形判定(aa):1 [全等]');
});

test('empty or whitespace query preserves original order and empty ranges', () => {
  const res = filterAndSortTags(SAMPLE_TAGS, '   ');
  assert.equal(res.length, SAMPLE_TAGS.length);
  assert.deepEqual(
    res.map((r) => [r.tag, r.count]),
    SAMPLE_TAGS
  );
  assert.ok(res.every((r) => r.ranges.length === 0));
});

test('Chinese exact, prefix, and substring matching ranks exact > prefix > substring then count', () => {
  const res = filterAndSortTags(SAMPLE_TAGS, '相似');
  assert.deepEqual(
    res.map((r) => r.tag),
    [
      '相似', // exact (100)
      '相似三角形判定 1：两个角对应相等', // prefix (80), count 31
      '相似三角形判定（AA）', // prefix (80), count 25
    ]
  );
});

test('substring match ranks below prefix match', () => {
  const tags = [
    ['平行四边形的判定与性质', 50],
    ['判定方法总结', 10],
    ['全等判定', 20],
  ];
  const res = filterAndSortTags(tags, '判定');
  assert.deepEqual(
    res.map((r) => r.tag),
    ['判定方法总结', '平行四边形的判定与性质', '全等判定']
  );
});

test('case-insensitive and full/half-width punctuation matching works accurately', () => {
  const resAA = filterAndSortTags(SAMPLE_TAGS, '(aa)');
  assert.deepEqual(
    resAA.map((r) => r.tag),
    ['相似三角形判定（AA）']
  );
  assert.deepEqual(resAA[0].ranges, [[7, 11]]);

  const resColon = filterAndSortTags(SAMPLE_TAGS, '1:两个角');
  assert.deepEqual(
    resColon.map((r) => r.tag),
    ['相似三角形判定 1：两个角对应相等']
  );
  assert.deepEqual(resColon[0].ranges, [[8, 13]]);
});

test('space-separated multi-keyword matching requires all tokens (AND)', () => {
  const res1 = filterAndSortTags(SAMPLE_TAGS, '相似 aa');
  assert.deepEqual(
    res1.map((r) => r.tag),
    ['相似三角形判定（AA）']
  );
  assert.deepEqual(res1[0].ranges, [
    [0, 2],
    [8, 10],
  ]);

  const res2 = filterAndSortTags(SAMPLE_TAGS, '二次 性质');
  assert.deepEqual(
    res2.map((r) => r.tag),
    ['二次函数图像与性质']
  );

  const res3 = filterAndSortTags(SAMPLE_TAGS, 'xs aa');
  assert.deepEqual(
    res3.map((r) => r.tag),
    ['相似三角形判定（AA）']
  );
});

test('pinyin initial and full/prefix pinyin matching work', () => {
  const resInitial = filterAndSortTags(SAMPLE_TAGS, 'ggdl');
  assert.deepEqual(
    resInitial.map((r) => r.tag),
    ['勾股定理']
  );
  assert.deepEqual(resInitial[0].ranges, [[0, 4]]);

  const resFull = filterAndSortTags(SAMPLE_TAGS, 'gougu');
  assert.deepEqual(
    resFull.map((r) => r.tag),
    ['勾股定理']
  );
  assert.deepEqual(resFull[0].ranges, [[0, 2]]);

  const resErci = filterAndSortTags(SAMPLE_TAGS, 'erci');
  assert.deepEqual(
    resErci.map((r) => r.tag),
    ['二次函数图像与性质']
  );
});

test('non-contiguous pinyin fallback works for length >= 3 and avoids 1-2 char false positives', () => {
  const resLong = filterAndSortTags(SAMPLE_TAGS, 'zfxpd');
  assert.deepEqual(
    resLong.map((r) => r.tag),
    ['正方形的性质与判定']
  );

  const tagsForNoise = [
    ['函数图像与性质', 20], // h-s-t-x-y-x-z (non-contiguous h...x? actually s...x: 'hs' -> 函数, 'sx' -> 数...性)
    ['相似三角形', 10],
  ];
  // 2-char 'sx' must NOT match non-contiguous '数' + '性' in '函数图像与性质'
  const resShort = filterAndSortTags(tagsForNoise, 'sx');
  assert.deepEqual(resShort, []);

  // 2-char 'xs' matches contiguous '相似' only, not non-contiguous chars
  const resXs = filterAndSortTags(
    [
      ['函数与性质', 20],
      ['相似三角形判定（AA）', 10],
    ],
    'xs'
  );
  assert.deepEqual(
    resXs.map((r) => r.tag),
    ['相似三角形判定（AA）']
  );
});

test('mergeIndicesToRanges and splitHighlightSegments reconstruct exact original text', () => {
  const text = '相似三角形判定（AA）';
  const ranges = mergeIndicesToRanges([9, 1, 0, 8, 9], text.length);
  assert.deepEqual(ranges, [
    [0, 2],
    [8, 10],
  ]);

  const segments = splitHighlightSegments(text, ranges);
  assert.deepEqual(segments, [
    { text: '相似', highlight: true },
    { text: '三角形判定（', highlight: false },
    { text: 'AA', highlight: true },
    { text: '）', highlight: false },
  ]);
  assert.equal(segments.map((s) => s.text).join(''), text);
});

test('tokenizeQuery handles extra whitespace cleanly', () => {
  assert.deepEqual(tokenizeQuery('  相似　 AA  '), ['相似', 'aa']);
  assert.equal(matchTag('勾股定理', '').matched, true);
});

test('canonicalTagKey unifies whitespace, full/half-width, and case', () => {
  assert.equal(
    canonicalTagKey('相似三角形判定（AA）'),
    canonicalTagKey('相似三角形判定 ( aa )')
  );
  assert.equal(
    canonicalTagKey('相似基础模型（反 A 字）'),
    canonicalTagKey('相似基础模型(反A字)')
  );
});
