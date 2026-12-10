import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rehypeKbStructure,
  hasClass,
  extractPlainText,
} from './kbFormat.js';

const t = (value) => ({ type: 'text', value });
const el = (tagName, children = [], properties = {}) => ({
  type: 'element',
  tagName,
  properties,
  children,
});
const p = (...children) => el('p', children);
const strong = (...children) => el('strong', children);
const hr = () => el('hr', []);
const katexInline = (latexText) =>
  el(
    'span',
    [
      el('span', [t(latexText)], { className: ['katex-mathml'] }),
      el('span', [t(latexText)], { className: ['katex-html'] }),
    ],
    { className: ['katex'] }
  );

test('splits top-level <hr> sections into .kb-sec-card, marks titles/callouts, and groups ①②③④ multi-line derivations', () => {
  const tree = {
    type: 'root',
    children: [
      p(t('⚠️ 陷阱：条件 '), katexInline('ax_1^2+bx_1=ax_2^2+bx_2'), t(' 中缺少 c，必须先补全。')),
      hr(),
      p(strong(t('例 3（第 132 页·例 7，对称轴 '), katexInline('x=1'), t('，顶点 (1,2)）'))),
      el('blockquote', [p(t('开口向下，顶点 (1,2)，判断 ①~④。'))]),
      p(t('① '), katexInline('-\\frac{b}{2a}=1 \\Rightarrow b=-2a'), t(' ✔')),
      p(t('② 顶点式 '), katexInline('y=a(x-1)^2+2')),
      p(t('向下移 c 个单位：'), katexInline('y=a(x-1)^2-a')),
      p(t('代入 x=2：'), katexInline('y=0'), t(' ✔')),
      p(t('（见第 132 页蓝笔推导：'), katexInline('a+2'), t(' 即截距 c）')),
      p(t('③ 由图象知 '), katexInline('f(-1)<0')),
      p(t('综合：'), katexInline('-1<a<-\\frac{1}{2}'), t(' ✔')),
      p(t('④ 方程的判别式：'), katexInline('\\Delta>0'), t(' ✔')),
      p(strong(t('四个全对，选 D。'))),
      hr(),
      p(strong(t('例 4（第 132 页·例 8，开口向上）'))),
      el('blockquote', [p(t('开口向上，对称轴在 -1 与 0 之间。'))]),
      p(t('① '), katexInline('abc=(+)(+)(-)<0'), t(' ✘')),
    ],
  };

  rehypeKbStructure()(tree);

  // 顶层 3 个独立卡片，不再残留顶层 <hr>
  assert.equal(tree.children.length, 3);
  assert.ok(tree.children.every((n) => n.tagName === 'section' && hasClass(n, 'kb-sec-card')));

  // 卡片 1：陷阱警告条
  const card1Children = tree.children[0].children;
  assert.equal(card1Children.length, 1);
  assert.ok(hasClass(card1Children[0], 'kb-callout-warn'));

  // 卡片 2：例 3 标题 + blockquote + 4 个 .kb-subitem + 独立结论卡
  const card2Children = tree.children[1].children;
  assert.ok(hasClass(card2Children[0], 'kb-sec-title'));
  assert.equal(card2Children[1].tagName, 'blockquote');

  const subItems = card2Children.filter((n) => hasClass(n, 'kb-subitem'));
  assert.equal(subItems.length, 4);
  assert.deepEqual(
    subItems.map((s) => extractPlainText(s.children[0])),
    ['①', '②', '③', '④']
  );

  // ② 应把 4 行连续推导/出处合并在一个 .kb-subitem-body 中，且最后一行标注 .kb-source-note
  const item2Body = subItems[1].children[1].children;
  assert.equal(item2Body.length, 4);
  assert.ok(!/^[②]/.test(extractPlainText(item2Body[0])));
  assert.ok(extractPlainText(item2Body[0]).startsWith('顶点式'));
  assert.ok(hasClass(item2Body[3], 'kb-source-note'));

  // **四个全对，选 D。** 应在 ④ 外部并被标记为 .kb-callout-concl
  const lastCard2 = card2Children[card2Children.length - 1];
  assert.ok(!hasClass(lastCard2, 'kb-subitem'));
  assert.ok(hasClass(lastCard2, 'kb-callout-concl'));

  // 卡片 3：例 4 标题 + blockquote + ①
  const card3Children = tree.children[2].children;
  assert.ok(hasClass(card3Children[0], 'kb-sec-title'));
  assert.equal(card3Children[1].tagName, 'blockquote');
  assert.ok(hasClass(card3Children[2], 'kb-subitem'));
  assert.equal(extractPlainText(card3Children[2].children[0]), '①');
});

test('does not falsely turn inline circled references like ①③④ or ①、② into .kb-subitem, while handling bolded **①**', () => {
  const tree = {
    type: 'root',
    children: [
      p(t('①③④正确，共 3 个。')),
      p(t('①、② 均成立。')),
      p(t('①正确。')),
      p(strong(t('①')), t(' 先证明三角形相似。')),
      p(t('故可得对应边成比例。')),
    ],
  };

  rehypeKbStructure()(tree);

  const subItems = tree.children.filter((n) => hasClass(n, 'kb-subitem'));
  assert.equal(subItems.length, 1);
  assert.equal(extractPlainText(subItems[0].children[0]), '①');
  assert.equal(subItems[0].children[1].children.length, 2);
  assert.equal(extractPlainText(subItems[0].children[1].children[0]), '先证明三角形相似。');
});

test('leaves replies without <hr> unwrapped while still enhancing subitems and tips', () => {
  const tree = {
    type: 'root',
    children: [
      p(t('💡 提示：先求顶点坐标再分类。')),
      p(t('① 讨论 a>0 的情况。')),
      p(t('② 讨论 a<0 的情况。')),
    ],
  };

  rehypeKbStructure()(tree);

  assert.ok(!tree.children.some((n) => n.tagName === 'section'));
  assert.ok(hasClass(tree.children[0], 'kb-callout-tip'));
  assert.equal(tree.children.filter((n) => hasClass(n, 'kb-subitem')).length, 2);
});

test('handles trailing <hr> during SSE streaming without creating empty cards', () => {
  const tree = {
    type: 'root',
    children: [
      p(strong(t('例 1'))),
      p(t('正文内容')),
      hr(),
      t('\n'),
    ],
  };

  rehypeKbStructure()(tree);

  assert.equal(tree.children.length, 1);
  assert.equal(tree.children[0].tagName, 'section');
  assert.ok(hasClass(tree.children[0], 'kb-sec-card'));
});

test('applies counter-reset inline style on <ol start="3">', () => {
  const tree = {
    type: 'root',
    children: [
      el(
        'ol',
        [el('li', [p(t('第三步'))]), el('li', [p(t('第四步'))])],
        { start: 3 }
      ),
    ],
  };

  rehypeKbStructure()(tree);

  assert.equal(tree.children[0].properties.style, 'counter-reset: kb-ol 2');
});
