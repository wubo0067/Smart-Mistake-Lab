import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeMathDelimiters,
  splitSummarySections,
  expandInlineCircledSteps,
  autoSegmentLegacyParagraph,
  parseSectionBlocks,
  parseSummary,
  isCircledStepNum,
} from './summaryFormat.js';

test('parses new single-question 3-part summary cleanly', () => {
  const raw = [
    '思路：利用已知点坐标代入解析式联立求解系数 a、b。',
    '1. **代入点 A 建立关系**：设抛物线解析式为 y=ax²+bx+2，代入 (-1,0) 得 b=a+2。',
    '2. **代入点 B 联立求解**：代入 (2,0) 并消元，解得 a=-1，进而 b=1。',
    '结论：抛物线的解析式为 y=-x²+x+2。',
  ].join('\n');

  const parsed = parseSummary(raw);
  assert.equal(parsed.hasMultipleQuestions, false);
  assert.equal(parsed.sections.length, 1);
  assert.equal(parsed.sections[0].label, null);

  const blocks = parsed.sections[0].blocks;
  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks[0], {
    type: 'idea',
    text: '利用已知点坐标代入解析式联立求解系数 a、b。',
  });
  assert.deepEqual(blocks[1], {
    type: 'step',
    num: '1',
    title: '代入点 A 建立关系',
    text: '设抛物线解析式为 y=ax²+bx+2，代入 (-1,0) 得 b=a+2。',
  });
  assert.equal(blocks[2].type, 'step');
  assert.equal(blocks[2].num, '2');
  assert.deepEqual(blocks[3], {
    type: 'conclusion',
    text: '抛物线的解析式为 y=-x²+x+2。',
  });
});

test('parses multi-question 3-part summary including (2)i and casework sub-bullets', () => {
  const raw = [
    '(1)',
    '思路：先由直径对直角导角证明垂直。',
    '1. **设角导互余**：设 α=∠BCD，β=∠ABC，则 α+β=90°。',
    '结论：CE 是 ⊙O 的切线。',
    '',
    '(2)i',
    '思路：承接第(1)问，按动点位置分类讨论。',
    '1. **分情况构造相似**：',
    '- 情况 1：当点 P 在线段 AB 上时，由 AA 判定得相似。',
    '- 情况 2：当点 P 在延长线上时，不符合题意舍去。',
    '结论：CF=2CD。',
  ].join('\n');

  const parsed = parseSummary(raw);
  assert.equal(parsed.hasMultipleQuestions, true);
  assert.equal(parsed.sections.length, 2);
  assert.equal(parsed.sections[0].label, '(1)');
  assert.equal(parsed.sections[1].label, '(2)i');

  const stepBlock = parsed.sections[1].blocks.find((b) => b.type === 'step');
  assert.ok(stepBlock);
  assert.equal(stepBlock.title, '分情况构造相似');
  assert.ok(stepBlock.text.includes('- 情况 1：'));
  assert.ok(stepBlock.text.includes('- 情况 2：'));
});

test('auto-segments legacy geometry wall-of-text losslessly while protecting parentheses', () => {
  const legacy =
    '(1) 设 α=∠BCD，β=∠ABC。因为 AB 为直径，O 为圆心，所以 OB=OC，故 ∠OCB=∠OBC=β。又 D 在 AB 上，所以 ∠CBD=∠CBA=β。在 Rt△BCD 中，CD⊥AB，故 α+β=90°。由题设 α=∠BCE，且 CE 在 CB 的外侧、OC 在 CB 的内侧，因此 ∠OCE=∠OCB+∠BCE=β+α=90°。于是 OC⊥CE。CE 经过半径 OC 的外端 C，所以 CE 是 ⊙O 的切线。\n\n' +
    '(2)i 记 γ=∠BOC。由圆周角定理，∠AOC=2∠ABC=2β；又 A、O、B 共线，所以 γ=180°-2β=2α。由第(1)问知 ∠OCE=90°，而题设 ∠FCE=2β，结合图中 OC 位于 ∠FCE 内部，可得 ∠OCF=∠FCE-∠OCE=2β-90°。因为 β=90°-α，所以 ∠OCF=90°-2α=90°-γ。在 △OCF 中，OC=OF，故 ∠OFC=∠OCF，从而 ∠COF=180°-2(90°-γ)=2γ。取 CF 的中点 H，连接 OH；由等腰三角形性质，OH⊥CF，且 OH 平分 ∠COF，所以 ∠COH=γ。又 CD⊥AB，故在 Rt△OCD 中 ∠COD=γ。于是 Rt△OCH 与 Rt△OCD 中，∠OHC=∠ODC=90°，∠COH=∠COD，OC 为公共边，所以 △OCH≌△OCD（AAS），得 CH=CD。因为 H 是 CF 的中点，所以 CF=2CH=2CD。';

  const parsed = parseSummary(legacy);
  assert.equal(parsed.sections.length, 2);
  assert.equal(parsed.sections[0].label, '(1)');
  assert.equal(parsed.sections[1].label, '(2)i');

  // 每一小问的长段落都被拆分为多个易读短段
  assert.ok(parsed.sections[0].blocks.length >= 2);
  assert.ok(parsed.sections[1].blocks.length >= 3);

  // 无损性校验：合并所有段落后每个非空白字符都严格保留
  const compactOriginal = (s) => s.replace(/^\(\d+\)[i]?\s*/gm, '').replace(/\s+/g, '');
  const reconstructed1 = parsed.sections[0].blocks.map((b) => b.text).join('').replace(/\s+/g, '');
  const reconstructed2 = parsed.sections[1].blocks.map((b) => b.text).join('').replace(/\s+/g, '');
  assert.equal(reconstructed1, compactOriginal(legacy.split('\n\n')[0]));
  assert.equal(reconstructed2, compactOriginal(legacy.split('\n\n')[1]));
});

test('expands legacy inline circled steps ① ② into distinct step blocks', () => {
  const legacyPhysics =
    '(1) ① 由图乙，当电压表示数 U=3 V 时，对应电流 I=0.2 A。 ② 串联电路中电源电压为 5 V，因此灯泡功率 P=1.5 W。';
  const parsed = parseSummary(legacyPhysics);
  assert.equal(parsed.sections.length, 1);
  assert.equal(parsed.sections[0].label, '(1)');
  const blocks = parsed.sections[0].blocks;
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'step');
  assert.equal(blocks[0].num, '①');
  assert.equal(blocks[1].type, 'step');
  assert.equal(blocks[1].num, '②');
});

test('does not misparse decimals (1.5 W), coordinates (2,0), or ratios (P1:P2=5:6)', () => {
  const text = [
    '思路：根据功率比计算电阻。',
    '1. 由功率 P1=(9-6)×0.5=1.5 W 与 P1:P2=5:6，得交点 (2,0)。',
    '1.5 W 为最大安全功率，满足题意。',
  ].join('\n');

  const blocks = parseSectionBlocks(text);
  assert.equal(blocks[0].type, 'idea');
  assert.equal(blocks[1].type, 'step');
  assert.equal(blocks[1].num, '1');
  assert.equal(blocks[1].title, null);
  // '1.5 W...' attached to step 1 or kept as paragraph, NOT parsed as step '1'
  assert.ok(!blocks.some((b) => b.type === 'step' && b.num === '1' && b.text.startsWith('5 W')));

  const sec = splitSummarySections('交点为\n(2,0)\n即可。');
  assert.equal(sec.length, 1);
  assert.equal(sec[0].label, null);
});

test('normalizeMathDelimiters converts \\(...\\) and \\[...\\] for KaTeX', () => {
  const input = '已知 \\( x^2 + y^2 = 1 \\) 且已存在 $a=2$，以及 \\[ S = \\pi r^2 \\]。';
  assert.equal(
    normalizeMathDelimiters(input),
    '已知 $x^2 + y^2 = 1$ 且已存在 $a=2$，以及 $$S = \\pi r^2$$。'
  );
});

test('autoSegmentLegacyParagraph protects $...$ internal semicolons', () => {
  const s =
    '第一步先仔细观察题干给出的已知条件，题目说明集合关系满足 $a=1; b=2$ 这样的数学表达式并由此继续推导更多几何与代数性质。因为两组三角形满足对应角相等所以相似，对应边成比例的关系可以直接代换已知线段并得到最终的比值关系式子。最后经过一步步化简整理即可顺利求得所需答案。';
  const chunks = autoSegmentLegacyParagraph(s);
  assert.ok(chunks.length >= 2);
  // 确认 $a=1; b=2$ 没有在分号处被切开
  assert.ok(chunks.some((c) => c.includes('$a=1; b=2$')));
});

test('expandInlineCircledSteps leaves already line-separated circled steps unchanged', () => {
  const s = '① 第一步\n② 第二步';
  assert.equal(expandInlineCircledSteps(s), s);
});

test('parses (1) ① / (1) ② and compact (1)① sub-question headers cleanly', () => {
  const raw = [
    '(1) ①',
    '思路：先求垂足 P。',
    '1. **求垂足**：得 P=(1,0)。',
    '结论：H 的坐标为 (-2,0)。',
    '',
    '(1) ②',
    '思路：再求中心 P。',
    '1. **求距离**：距离为 1。',
    '结论：点 A 到直线 l 的距离为 1。',
    '',
    '(2)',
    '思路：设动点坐标。',
    '1. **列轨迹**：写出关系。',
    '结论：范围是 (-9, √2]。',
  ].join('\n');

  const parsed = parseSummary(raw);
  assert.equal(parsed.hasMultipleQuestions, true);
  assert.deepEqual(
    parsed.sections.map((s) => s.label),
    ['(1)①', '(1)②', '(2)']
  );
  assert.ok(!parsed.sections[0].blocks.some((b) => b.text === '①'));
  assert.ok(!parsed.sections[1].blocks.some((b) => b.text === '②'));

  const compact = splitSummarySections('(1)①先求垂足。\n结论：P=(1,0)。');
  assert.equal(compact.length, 1);
  assert.equal(compact[0].label, '(1)①');
  assert.equal(compact[0].body, '先求垂足。\n结论：P=(1,0)。');
});

test('merges cross-line (1) followed by standalone ① into (1)① badge', () => {
  const raw = '(1)\n①\n思路：由对称性求解。\n结论：x=1。\n\n(1)\n②\n思路：同理可得。\n结论：y=2。';
  const parsed = parseSummary(raw);
  assert.deepEqual(
    parsed.sections.map((s) => s.label),
    ['(1)①', '(1)②']
  );
  assert.equal(parsed.sections[0].blocks[0].type, 'idea');
  assert.equal(parsed.sections[1].blocks[0].type, 'idea');
});

test('does not misparse (1) in ... as (1)i sub-question header', () => {
  const secs = splitSummarySections('(1) in this case x=1.');
  assert.equal(secs.length, 1);
  assert.equal(secs[0].label, '(1)');
  assert.equal(secs[0].body, 'in this case x=1.');
});

test('isCircledStepNum identifies ①..⑩ accurately', () => {
  assert.equal(isCircledStepNum('①'), true);
  assert.equal(isCircledStepNum(' ⑩ '), true);
  assert.equal(isCircledStepNum('1'), false);
  assert.equal(isCircledStepNum('第一步'), false);
  assert.equal(isCircledStepNum(''), false);
  assert.equal(isCircledStepNum(null), false);
});

test('does not falsely split numbered judgment steps or conclusion circled-digit references', () => {
  const raw = [
    '(1)',
    '思路：设正方形边长为 a，再逐项判断。',
    '1. **设坐标**：设 O(0,0)、A(a,0)，其中 0<p<a。',
    '2. **判断①**：OC=OA=a, CN=p, AM=p，由 SAS 可判定 △OCN≌△OAM，故①正确。',
    '5. **判断④**：设 r=p/a，可得 C(0,2√2+2)，故④正确。结论：①③④正确，共3个，选择 C。',
  ].join('\n');

  const parsed = parseSummary(raw);
  const blocks = parsed.sections[0].blocks;
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0].type, 'idea');
  assert.deepEqual(
    blocks.slice(1).map((b) => ({ type: b.type, num: b.num, title: b.title })),
    [
      { type: 'step', num: '1', title: '设坐标' },
      { type: 'step', num: '2', title: '判断①' },
      { type: 'step', num: '5', title: '判断④' },
    ]
  );
  assert.ok(blocks[2].text.includes('故①正确。'));
  assert.ok(blocks[3].text.includes('结论：①③④正确，共3个，选择 C。'));
  assert.ok(!blocks.some((b) => isCircledStepNum(b.num)));
});

test('keeps idea/conclusion inline references intact while cleanly splitting real sequential circled steps', () => {
  const ideaLine = '思路：先判断①，再验证②。';
  const conclLine = '结论：①③④正确，共3个。';
  assert.equal(expandInlineCircledSteps(ideaLine), ideaLine);
  assert.equal(expandInlineCircledSteps(conclLine), conclLine);

  const realInline = '① 证明△OCN≌△OAM，故①正确。 ② 比较线段长度，故②错误。';
  const expanded = expandInlineCircledSteps(realInline);
  assert.equal(expanded, '① 证明△OCN≌△OAM，故①正确。\n② 比较线段长度，故②错误。');

  const blocks = parseSectionBlocks(realInline);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].num, '①');
  assert.ok(blocks[0].text.endsWith('故①正确。'));
  assert.equal(blocks[1].num, '②');
  assert.ok(blocks[1].text.endsWith('故②错误。'));
});
