import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KB_CTX_DELIMITER,
  KB_FLOAT_RECT_LS_KEY,
  KB_FLOAT_MIN_W,
  buildProblemContextText,
  buildProblemKbPayload,
  stripProblemKbContext,
  buildTagAskPrompt,
  buildProblemAskPrompt,
  buildSelectionAskPrompt,
  buildKbExcerptHtml,
  computeDefaultFloatingKbRect,
  clampFloatingKbRect,
  snapFloatingKbRect,
  computeResizedFloatingKbRect,
  loadSavedKbFloatRect,
  saveKbFloatRect,
} from './problemKbChat.js';

test('buildProblemKbPayload and stripProblemKbContext round-trip cleanly with truncation', () => {
  const problem = {
    subject: '数学',
    title: '二次函数存在性',
    tags: ['相似三角形判定（AA）', '配方法'],
    content: '已知抛物线'.repeat(120),
    summary: '思路：设点坐标。\n'.repeat(60),
  };

  const ctx = buildProblemContextText(problem);
  assert.match(ctx, /学科：数学/);
  assert.match(ctx, /相似三角形判定（AA）、配方法/);
  assert.ok(ctx.includes('…'));

  const payload = buildProblemKbPayload({
    question: '请讲解配方法',
    problem,
    includeContext: true,
  });
  assert.ok(payload.includes(KB_CTX_DELIMITER));

  const stripped = stripProblemKbContext(payload);
  assert.equal(stripped.displayQuestion, '请讲解配方法');
  assert.match(stripped.contextBlock, /题目标题：二次函数存在性/);

  // 不附带上下文时不拼接分隔符
  const plain = buildProblemKbPayload({
    question: '请讲解配方法',
    problem,
    includeContext: false,
  });
  assert.equal(plain, '请讲解配方法');
  assert.deepEqual(stripProblemKbContext(plain), {
    displayQuestion: '请讲解配方法',
    contextBlock: '',
  });
});

test('builds concise tag and problem quick-ask prompts', () => {
  assert.match(buildTagAskPrompt('欧姆定律', '物理'), /物理中的「欧姆定律」/);
  assert.match(buildProblemAskPrompt(), /核心考点/);
});

test('buildKbExcerptHtml strips textbook images section, keeps bold emphasis, and sanitizes HTML', () => {
  const md = [
    '### 核心结论',
    '条件 **a > 0** 时开口向上。<script>alert(1)</script>',
    '',
    '---',
    '## 【教材原图】',
    '![教材第10页](http://localhost:8000/pdf_images/p10.png)',
  ].join('\n');

  const { html, text } = buildKbExcerptHtml(md, { question: '开口方向' });
  assert.ok(html.includes('<b>【知识库摘录 · 开口方向】</b>'));
  assert.ok(html.includes('<b>a &gt; 0</b>'));
  assert.ok(!html.includes('教材原图'));
  assert.ok(!html.includes('<script'));
  assert.match(text, /核心结论/);
});

test('buildSelectionAskPrompt normalizes whitespace and rejects too-short text', () => {
  assert.equal(buildSelectionAskPrompt('a', '数学'), '');
  assert.equal(buildSelectionAskPrompt('   ', '数学'), '');
  assert.equal(
    buildSelectionAskPrompt('  反比例函数中\n k 的几何意义  ', '数学'),
    '请结合数学教材详细讲解解题过程中提到的「反比例函数中 k 的几何意义」：概念含义、核心公式与在这类题中的应用。'
  );
});

test('floating KB rect helpers default left, snap, resize all directions, and persist safely', () => {
  const def = computeDefaultFloatingKbRect(1440, 900);
  assert.equal(def.x, 20);
  assert.ok(def.width >= KB_FLOAT_MIN_W && def.width <= 540);
  assert.ok(def.height >= 360 && def.height <= 760);

  const right = snapFloatingKbRect(def, 'right', 1440, 900);
  assert.equal(right.x, 1440 - def.width - 20);
  assert.equal(right.width, def.width);

  // 向左边缘内缩超过最小宽度时，右边界保持锚定
  const clampedW = computeResizedFloatingKbRect({ x: 100, y: 100, width: 420, height: 500 }, 'w', 300, 0, 1440, 900);
  assert.equal(clampedW.width, KB_FLOAT_MIN_W);
  assert.equal(clampedW.x, 520 - KB_FLOAT_MIN_W);

  // 东南角放大
  const grown = computeResizedFloatingKbRect({ x: 20, y: 80, width: 400, height: 500 }, 'se', 80, 60, 1440, 900);
  assert.equal(grown.width, 480);
  assert.equal(grown.height, 560);

  // 超界钳制
  const safe = clampFloatingKbRect({ x: 9999, y: -50, width: 500, height: 500 }, 1280, 800);
  assert.equal(safe.x, 1280 - 500 - 16);
  assert.equal(safe.y, 16);

  // 存储读写与损坏容错
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
  saveKbFloatRect(storage, grown);
  assert.ok(map.has(KB_FLOAT_RECT_LS_KEY));
  assert.deepEqual(loadSavedKbFloatRect(storage, 1440, 900), grown);

  map.set(KB_FLOAT_RECT_LS_KEY, '{bad-json');
  assert.deepEqual(loadSavedKbFloatRect(storage, 1440, 900), def);
});
