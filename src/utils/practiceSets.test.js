import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_BASKET_LS_KEY,
  loadDraftBasket,
  saveDraftBasket,
  toggleDraftItem,
  addDraftItems,
  removeDraftItems,
  moveDraftItem,
  smartPickProblems,
  extractIdeaHints,
  formatDuration,
  buildDefaultSetName,
  computeSetAccuracy,
} from './practiceSets.js';

function createMemStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    _map: map,
  };
}

test('draft basket persists per student and subject with dedupe/toggle/move', () => {
  const storage = createMemStorage();
  let list = loadDraftBasket(storage, 1, '数学');
  assert.deepEqual(list, []);

  list = toggleDraftItem(list, '数学/a.png');
  list = addDraftItems(list, ['数学/b.png', '数学/a.png', '数学/c.png']);
  assert.deepEqual(list, ['数学/a.png', '数学/b.png', '数学/c.png']);

  list = moveDraftItem(list, 2, 0);
  assert.deepEqual(list, ['数学/c.png', '数学/a.png', '数学/b.png']);

  saveDraftBasket(storage, 1, '数学', list);
  assert.deepEqual(loadDraftBasket(storage, 1, '数学'), ['数学/c.png', '数学/a.png', '数学/b.png']);
  assert.deepEqual(loadDraftBasket(storage, 1, '物理'), []);
  assert.deepEqual(loadDraftBasket(storage, 2, '数学'), []);

  list = removeDraftItems(list, ['数学/a.png']);
  assert.deepEqual(list, ['数学/c.png', '数学/b.png']);
  saveDraftBasket(storage, 1, '数学', []);
  assert.deepEqual(loadDraftBasket(storage, 1, '数学'), []);
  assert.ok(storage._map.has(DRAFT_BASKET_LS_KEY));
});

test('smartPickProblems filters mastery/tags/difficulty and rotates via seed', () => {
  const nowMs = Date.parse('2026-12-12T12:00:00');
  const pool = [
    { file_path: 'q1', mastery: '', practice_count: 0, difficulty: 3, tags: ['函数'], last_practiced_at: '' },
    { file_path: 'q2', mastery: 'practice', practice_count: 2, difficulty: 5, tags: ['函数', '几何'], last_practiced_at: '2026-12-01 10:00:00' },
    { file_path: 'q3', mastery: 'unfamiliar', practice_count: 1, difficulty: 4, tags: ['几何'], last_practiced_at: '2026-12-10 10:00:00' },
    { file_path: 'q4', mastery: 'mastered', practice_count: 5, difficulty: 2, tags: ['函数'], last_practiced_at: '2026-12-11 10:00:00' },
  ];

  // 默认排除 mastered，overdue_first 把未练过的 q1 放第一
  const r1 = smartPickProblems(pool, { count: 2, strategy: 'overdue_first', nowMs });
  assert.equal(r1.totalMatched, 3);
  assert.deepEqual(r1.picked.map((p) => p.file_path), ['q1', 'q2']);
  assert.match(r1.reasons.q1, /未练过/);
  assert.match(r1.reasons.q2, /11 天未练/);

  // 换一批（seed=1）轮换出下一组
  const r1Next = smartPickProblems(pool, { count: 2, strategy: 'overdue_first', seed: 1, nowMs });
  assert.equal(r1Next.picked.length, 2);
  assert.notDeepEqual(r1Next.picked.map((p) => p.file_path), ['q1', 'q2']);

  // hardest_first + tag AND 过滤
  const r2 = smartPickProblems(pool, {
    count: 5,
    masteries: ['practice', 'unfamiliar', 'mastered'],
    tags: ['函数', '几何'],
    tagMode: 'and',
    strategy: 'hardest_first',
    nowMs,
  });
  assert.deepEqual(r2.picked.map((p) => p.file_path), ['q2']);
  assert.match(r2.reasons.q2, /5★/);

  // random 稳定可复现
  const rr1 = smartPickProblems(pool, { count: 4, masteries: ['practice', 'unfamiliar', 'mastered'], strategy: 'random', seed: 3, nowMs });
  const rr2 = smartPickProblems(pool, { count: 4, masteries: ['practice', 'unfamiliar', 'mastered'], strategy: 'random', seed: 3, nowMs });
  assert.deepEqual(rr1.picked.map((p) => p.file_path), rr2.picked.map((p) => p.file_path));
});

test('extractIdeaHints returns only idea blocks without leaking steps or conclusions', () => {
  const summary = [
    '(1)',
    '思路：先利用对称轴求 b。',
    '1. **计算**：b=-2a。',
    '结论：b=-2a。',
    '',
    '(2)',
    '思路：分类讨论动点位置。',
    '结论：x=1 或 2。',
  ].join('\n');

  const hints = extractIdeaHints(summary);
  assert.deepEqual(hints, [
    { label: '(1)', text: '先利用对称轴求 b。' },
    { label: '(2)', text: '分类讨论动点位置。' },
  ]);
});

test('formatDuration, buildDefaultSetName, and computeSetAccuracy behave accurately', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(252), '04:12');
  assert.equal(formatDuration(3725), '1:02:05');

  const fixedNow = new Date(2026, 11, 12);
  assert.equal(buildDefaultSetName('数学', { sourceType: 'manual', now: fixedNow }), '数学 · 错题专练 (12-12)');
  assert.equal(buildDefaultSetName('数学', { sourceType: 'smart', now: fixedNow }), '数学 · 智能快组 (12-12)');
  assert.equal(buildDefaultSetName('物理', { tags: ['欧姆定律'], now: fixedNow }), '物理 · 欧姆定律专练 (12-12)');

  assert.equal(computeSetAccuracy(null), null);
  assert.equal(computeSetAccuracy({ correct_count: 0, wrong_count: 0 }), null);
  assert.equal(computeSetAccuracy({ correct_count: 8, wrong_count: 2 }), 80);
});
