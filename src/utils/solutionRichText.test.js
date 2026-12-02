import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SOLUTION_DEFAULT_COLOR,
  SOLUTION_HIGHLIGHT_BG,
  SOLUTION_TEXT_COLORS,
  normalizeColorHex,
  plainTextToSolutionHtml,
  sanitizeSolutionHtml,
  solutionHtmlToPlainText,
  getInitialSolutionHtml,
  serializeSolutionPayload,
} from './solutionRichText.js';

test('defines 5 curated study colors and highlight color', () => {
  assert.equal(SOLUTION_TEXT_COLORS.length, 5);
  assert.equal(SOLUTION_TEXT_COLORS[0].hex, SOLUTION_DEFAULT_COLOR);
  assert.equal(SOLUTION_HIGHLIGHT_BG, '#FFF0A8');
});

test('normalizeColorHex handles hex, rgb, rgba, and rejects transparent/invalid', () => {
  assert.equal(normalizeColorHex('#c74b4b'), '#C74B4B');
  assert.equal(normalizeColorHex('#abc'), '#AABBCC');
  assert.equal(normalizeColorHex('rgb(37, 99, 235)'), '#2563EB');
  assert.equal(normalizeColorHex('rgba(255, 240, 168, 1)'), '#FFF0A8');
  assert.equal(normalizeColorHex('rgba(0, 0, 0, 0)'), '');
  assert.equal(normalizeColorHex('transparent'), '');
  assert.equal(normalizeColorHex('not-a-color'), '');
});

test('plainTextToSolutionHtml escapes HTML special chars and preserves newlines', () => {
  assert.equal(
    plainTextToSolutionHtml('若 x<2 & y>0:\r\n则选 "A"'),
    '若 x&lt;2 &amp; y&gt;0:<br>则选 &quot;A&quot;'
  );
  assert.equal(plainTextToSolutionHtml(''), '');
});

test('sanitizeSolutionHtml preserves bold, study colors, highlight, and strips unsafe tags/styles', () => {
  const dirty =
    '<script>alert(1)</script>' +
    '<div onclick="evil()">第一步：<b>注意<font color="#c74b4b">易错点</font></b></div>' +
    '<p><span style="color: rgb(37, 99, 235); background-color: rgb(255, 240, 168); font-size: 28px; font-family: Arial; font-weight: 700;">关键公式</span>' +
    '<span style="background-color: #000000; color: #1f7a6b;">不要黑底</span></p>';

  const cleaned = sanitizeSolutionHtml(dirty);
  assert.ok(!cleaned.includes('<script'));
  assert.ok(!cleaned.includes('alert(1)'));
  assert.ok(!cleaned.includes('onclick'));
  assert.ok(!cleaned.includes('font-size'));
  assert.ok(!cleaned.includes('font-family'));
  assert.ok(!cleaned.includes('#000000'));
  assert.ok(cleaned.includes('<b>注意<span style="color: #C74B4B">易错点</span></b>'));
  assert.ok(cleaned.includes('color: #2563EB; background-color: #FFF0A8; font-weight: 700'));
  assert.ok(cleaned.includes('<span style="color: #1F7A6B">不要黑底</span>'));
});

test('sanitizeSolutionHtml normalizes empty/whitespace editor leftovers to empty string', () => {
  assert.equal(sanitizeSolutionHtml('<div><br></div>'), '');
  assert.equal(sanitizeSolutionHtml('<span>   &nbsp; </span><br>'), '');
});

test('solutionHtmlToPlainText extracts readable lines across contentEditable divs and br', () => {
  assert.equal(solutionHtmlToPlainText('第一行<div>第二行</div>'), '第一行\n第二行');
  assert.equal(solutionHtmlToPlainText('第一行<div><br></div><div>第三行</div>'), '第一行\n\n第三行');
  assert.equal(
    solutionHtmlToPlainText('<span style="color:#C74B4B">x&lt;1 &amp;amp; y&gt;0</span><br>完成'),
    'x<1 &amp; y>0\n完成'
  );
});

test('getInitialSolutionHtml prefers sanitized html and falls back to legacy plain text', () => {
  assert.equal(
    getInitialSolutionHtml({ text: '旧文本', html: '<b>加粗</b>新版' }),
    '<b>加粗</b>新版'
  );
  assert.equal(
    getInitialSolutionHtml({ text: '第一行\n第二行' }),
    '第一行<br>第二行'
  );
  assert.equal(getInitialSolutionHtml(null), '');
});

test('serializeSolutionPayload preserves text, sanitized html, and images', () => {
  const raw = serializeSolutionPayload({
    text: '注意符号',
    html: '<span style="color: rgb(199, 75, 75);" data-x="1">注意符号</span>',
    images: ['a_sol_1.png'],
  });
  assert.deepEqual(JSON.parse(raw), {
    text: '注意符号',
    html: '<span style="color: #C74B4B">注意符号</span>',
    images: ['a_sol_1.png'],
  });
});
