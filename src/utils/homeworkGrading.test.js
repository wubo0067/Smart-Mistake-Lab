import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultPaperTitle,
  computeHomeworkAccuracy,
  buildMistakeSummaryFromGradedQuestion,
  normalizeCropBox,
  movePageItem,
  formatTeacherCommentSections,
  summarizeQuestionsByPage,
  BASIS_META,
  STEP_STATUS_META,
  formatHomeworkAccuracyDisplay,
  canStartHomeworkGrading,
} from './homeworkGrading.js';

test('buildDefaultPaperTitle and computeHomeworkAccuracy return expected formats', () => {
  const now = new Date(2026, 11, 13);
  assert.equal(buildDefaultPaperTitle('物理', now), '物理作业卷 · 12-13');
  assert.equal(buildDefaultPaperTitle('', now), '');
  assert.equal(buildDefaultPaperTitle('   ', now), '');
  assert.equal(computeHomeworkAccuracy({ correct: 0, partial: 0, total: 0 }), 0);
  assert.equal(computeHomeworkAccuracy({ correct: 2, partial: 1, total: 4 }), 62.5);
});

test('canStartHomeworkGrading requires explicit subject, at least one page, and non-grading state', () => {
  assert.equal(canStartHomeworkGrading({ subject: '', pageCount: 2, grading: false }), false);
  assert.equal(canStartHomeworkGrading({ subject: '   ', pageCount: 2, grading: false }), false);
  assert.equal(canStartHomeworkGrading({ subject: '物理', pageCount: 0, grading: false }), false);
  assert.equal(canStartHomeworkGrading({ subject: '物理', pageCount: 2, grading: true }), false);
  assert.equal(canStartHomeworkGrading({ subject: '物理', pageCount: 2, grading: false }), true);
});

test('buildMistakeSummaryFromGradedQuestion emits 3-part compatible summary', () => {
  const s = buildMistakeSummaryFromGradedQuestion({
    analysis: '移项时忘记变号。',
    deduction_points: ['移项未变号', '漏写检验'],
    model_solution: '1. 移项得 2x=6。\n2. 解得 x=3。',
    standard_answer: 'x=3',
  });
  assert.match(s, /^思路：移项时忘记变号。/);
  assert.match(s, /1\. 移项得 2x=6/);
  assert.match(s, /漏写检验/);
  assert.match(s, /结论：x=3$/);
});

test('normalizeCropBox clamps coordinates and rejects tiny clicks', () => {
  assert.equal(normalizeCropBox({ x: 10, y: 10 }, { x: 12, y: 12 }, 500, 500), null);
  const box = normalizeCropBox({ x: 250, y: 500 }, { x: -20, y: 100 }, 500, 400);
  assert.deepEqual(box, { x: 0, y: 0.25, width: 0.5, height: 0.75 });
});

test('movePageItem reorders pages purely without mutation', () => {
  const orig = ['p1', 'p2', 'p3'];
  assert.deepEqual(movePageItem(orig, 0, 2), ['p2', 'p3', 'p1']);
  assert.deepEqual(orig, ['p1', 'p2', 'p3']);
});

test('formatTeacherCommentSections splits multi-batch headers and long historical paragraphs', () => {
  const raw =
    '【第 1 部分】整体表现优秀！选择题10道仅第7题失手，说明你对燃烧与灭火、微观示意图、曲线分析掌握扎实，计算步骤规范。' +
    '最关键的失分习惯有两点：一是第7题把调大进风口误读；二是11(2)方程式漏写点燃条件。' +
    '另外书写可以再工整一些。继续保持好习惯！' +
    '【第 5 页】整页表现非常出色！唯一的小遗憾是13(7)漏答提高能源利用率。建议今后先圈出角度词。';
  const secs = formatTeacherCommentSections(raw);
  assert.equal(secs.length, 2);
  assert.equal(secs[0].heading, '第 1 部分');
  assert.ok(secs[0].paragraphs.length >= 4);
  assert.equal(secs[0].paragraphs.some((p) => p.lead === '一是'), true);
  assert.equal(secs[0].paragraphs.some((p) => p.lead === '二是'), true);
  assert.equal(secs[1].heading, '第 5 页');
  assert.ok(secs[1].paragraphs.length >= 2);
});

test('formatTeacherCommentSections preserves structured newline lead-ins', () => {
  const raw = '亮点肯定：步骤规范。\n\n核心失分点：漏写单位。\n\n提分建议：完成后检查单位。';
  const secs = formatTeacherCommentSections(raw);
  assert.equal(secs.length, 1);
  assert.equal(secs[0].heading, '');
  assert.equal(secs[0].paragraphs.length, 3);
  assert.equal(secs[0].paragraphs[0].lead, '亮点肯定：');
  assert.equal(secs[0].paragraphs[1].lead, '核心失分点：');
  assert.equal(secs[0].paragraphs[2].lead, '提分建议：');
});

test('summarizeQuestionsByPage aggregates counts and statuses per page', () => {
  const map = summarizeQuestionsByPage(
    [
      { page_index: 1, effective_verdict: 'correct' },
      { page_index: 1, effective_verdict: 'partial' },
      { page_index: 2, effective_verdict: 'wrong' },
      { page_index: 2, needs_review: true, verdict: 'wrong' },
    ],
    [{ page_index: 1 }, { page_index: 2 }, { page_index: 3 }]
  );
  assert.deepEqual(map.get(1), {
    pageIndex: 1, total: 2, correctCount: 1, partialCount: 1, wrongCount: 0, blankCount: 0, needsReviewCount: 0,
  });
  assert.deepEqual(map.get(2), {
    pageIndex: 2, total: 2, correctCount: 0, partialCount: 0, wrongCount: 1, blankCount: 0, needsReviewCount: 1,
  });
  assert.deepEqual(map.get(3), {
    pageIndex: 3, total: 0, correctCount: 0, partialCount: 0, wrongCount: 0, blankCount: 0, needsReviewCount: 0,
  });
});

test('formatHomeworkAccuracyDisplay and BASIS_META expose clear review states', () => {
  assert.equal(BASIS_META.reference.label, '教师依据');
  assert.equal(BASIS_META.ai.label, 'AI 自解');
  assert.deepEqual(STEP_STATUS_META.unknown, { icon: '?', label: '待核查', cls: 'unknown' });
  assert.equal(
    formatHomeworkAccuracyDisplay({ total_questions: 2, judged_count: 0, needs_review_count: 2, accuracy_rate: 0 }),
    '待复核'
  );
  assert.equal(
    formatHomeworkAccuracyDisplay({ total_questions: 4, judged_count: 3, needs_review_count: 1, accuracy_rate: 83.3 }),
    '83.3%'
  );
});
