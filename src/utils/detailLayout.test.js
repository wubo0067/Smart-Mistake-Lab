import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DETAIL_LAYOUT_LS_KEY,
  DEFAULT_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  MIN_MODAL_WIDTH,
  MIN_MODAL_HEIGHT,
  getDefaultDetailModalSize,
  getMaximizedDetailModalSize,
  clampDetailModalSize,
  computeResizedModalSize,
  computeSplitRatio,
  computeProportionalMetrics,
  shouldInlineHeaderNav,
  computePreviewFitScale,
  computeFloatingLeftOffset,
  clampDetailModalOffset,
  computeDraggedModalOffset,
  loadSavedDetailLayout,
  saveDetailLayout,
} from './detailLayout.js';

test('computes default and maximized modal dimensions within viewport', () => {
  assert.deepEqual(getDefaultDetailModalSize(1600, 1000), { width: 1400, height: 900 });
  assert.deepEqual(getDefaultDetailModalSize(1280, 720), { width: 1203, height: 648 });
  assert.deepEqual(getMaximizedDetailModalSize(1600, 1000), { width: 1584, height: 984 });
});

test('clamps custom size within min bounds and viewport margins', () => {
  const clampedMin = clampDetailModalSize({ width: 300, height: 200 }, 1600, 1000);
  assert.deepEqual(clampedMin, { width: MIN_MODAL_WIDTH, height: MIN_MODAL_HEIGHT });

  const clampedMax = clampDetailModalSize({ width: 2000, height: 1500 }, 1600, 1000);
  assert.deepEqual(clampedMax, { width: 1576, height: 976 });

  // 小视口自适应兜底
  const smallVp = clampDetailModalSize({ width: 900, height: 700 }, 700, 480);
  assert.deepEqual(smallVp, { width: 676, height: 456 });
});

test('symmetric 2x drag resize follows pointer across all 8 directions', () => {
  const start = { width: 1000, height: 700 };

  assert.deepEqual(computeResizedModalSize(start, 40, 0, 'e', 1600, 1000), { width: 1080, height: 700 });
  assert.deepEqual(computeResizedModalSize(start, -40, 0, 'w', 1600, 1000), { width: 1080, height: 700 });
  assert.deepEqual(computeResizedModalSize(start, 0, 50, 's', 1600, 1000), { width: 1000, height: 800 });
  assert.deepEqual(computeResizedModalSize(start, 0, -50, 'n', 1600, 1000), { width: 1000, height: 800 });

  assert.deepEqual(computeResizedModalSize(start, 60, 40, 'se', 1600, 1000), { width: 1120, height: 780 });
  assert.deepEqual(computeResizedModalSize(start, -60, -40, 'nw', 1600, 1000), { width: 1120, height: 780 });
  assert.deepEqual(computeResizedModalSize(start, 30, -30, 'ne', 1600, 1000), { width: 1060, height: 760 });
  assert.deepEqual(computeResizedModalSize(start, -30, 30, 'sw', 1600, 1000), { width: 1060, height: 760 });
});

test('computes and clamps split ratio safely', () => {
  assert.equal(computeSplitRatio(500, 100, 1000), 0.4);
  assert.equal(computeSplitRatio(150, 100, 1000), MIN_SPLIT_RATIO);
  assert.equal(computeSplitRatio(950, 100, 1000), MAX_SPLIT_RATIO);
  assert.equal(computeSplitRatio(500, 100, 0), DEFAULT_SPLIT_RATIO);
});

test('proportional inner box metrics scale monotonically with modal height', () => {
  const small = computeProportionalMetrics(560);
  const medium = computeProportionalMetrics(820);
  const large = computeProportionalMetrics(1200);

  assert.ok(small.imgCardMinHeight < medium.imgCardMinHeight);
  assert.ok(medium.imgCardMinHeight < large.imgCardMinHeight);

  assert.ok(small.imgMaxHeight < medium.imgMaxHeight);
  assert.ok(medium.imgMaxHeight < large.imgMaxHeight);

  assert.ok(small.summaryCollapseHeight < medium.summaryCollapseHeight);
  assert.ok(medium.summaryCollapseHeight < large.summaryCollapseHeight);

  assert.ok(small.solutionMinHeight < medium.solutionMinHeight);
  assert.ok(medium.solutionMinHeight < large.solutionMinHeight);

  assert.ok(small.ocrPreviewMaxHeight < medium.ocrPreviewMaxHeight);
  assert.ok(medium.ocrPreviewMaxHeight < large.ocrPreviewMaxHeight);
});

test('shouldInlineHeaderNav switches to header controls when maximized or tight', () => {
  assert.equal(shouldInlineHeaderNav(1200, 1600, false), false);
  assert.equal(shouldInlineHeaderNav(1200, 1600, true), true);
  assert.equal(shouldInlineHeaderNav(1500, 1600, false), true);
  assert.equal(shouldInlineHeaderNav(1460, 1600, false), false);
});

test('loadSavedDetailLayout and saveDetailLayout handle valid, invalid, and throwing storage', () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
  };

  assert.deepEqual(loadSavedDetailLayout(storage), {
    width: null,
    height: null,
    maximized: false,
    splitRatio: DEFAULT_SPLIT_RATIO,
  });

  saveDetailLayout(storage, { width: 1320.4, height: 860.8, maximized: true, splitRatio: 0.9 });
  assert.deepEqual(loadSavedDetailLayout(storage), {
    width: 1320,
    height: 861,
    maximized: true,
    splitRatio: MAX_SPLIT_RATIO,
  });

  mem.set(DETAIL_LAYOUT_LS_KEY, '{broken json');
  assert.deepEqual(loadSavedDetailLayout(storage), {
    width: null,
    height: null,
    maximized: false,
    splitRatio: DEFAULT_SPLIT_RATIO,
  });

  const brokenStorage = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.doesNotThrow(() => saveDetailLayout(brokenStorage, { width: 1000, height: 700 }));
  assert.deepEqual(loadSavedDetailLayout(brokenStorage), {
    width: null,
    height: null,
    maximized: false,
    splitRatio: DEFAULT_SPLIT_RATIO,
  });
});

test('computePreviewFitScale caps width to left half when floatingLeft on desktop', () => {
  // 1600x900 桌面视口，大图 1200x600
  const centerScale = computePreviewFitScale(1200, 600, 1600, 900, false);
  const floatLeftScale = computePreviewFitScale(1200, 600, 1600, 900, true);
  // maxW = min(1600*0.48=768, 860) - 28 = 740 => 740 / 1200
  assert.ok(Math.abs(floatLeftScale - 740 / 1200) < 1e-6);
  assert.ok(centerScale > floatLeftScale);

  // 小屏 (< 1024) 即使传 floatingLeft=true 也按正常居中逻辑充分利用宽度
  const mobileCenter = computePreviewFitScale(1200, 600, 900, 700, false);
  const mobileFloat = computePreviewFitScale(1200, 600, 900, 700, true);
  assert.equal(mobileFloat, mobileCenter);

  // 小图本身不超过容器，保持 1:1
  assert.equal(computePreviewFitScale(400, 300, 1600, 900, true), 1);
});

test('computeFloatingLeftOffset docks preview window cleanly to left margin', () => {
  assert.equal(computeFloatingLeftOffset(700, 1600, 16), -434);
  assert.equal(computeFloatingLeftOffset(1580, 1600, 16), 0);
  assert.equal(computeFloatingLeftOffset(0, 1600, 16), 0);
});

test('clampDetailModalOffset and computeDraggedModalOffset keep modal inside viewport', () => {
  // vw=1600, width=1200 => maxX = (1600-1200)/2 - 8 = 192
  // vh=900, height=700 => maxY = (900-700)/2 - 8 = 92
  assert.deepEqual(
    clampDetailModalOffset({ x: 300, y: -200 }, { width: 1200, height: 700 }, 1600, 900, 8),
    { x: 192, y: -92 }
  );
  assert.deepEqual(
    computeDraggedModalOffset({ x: 50, y: 20 }, 100, -40, { width: 1200, height: 700 }, 1600, 900, 8),
    { x: 150, y: -20 }
  );
  // 弹窗几乎撑满视口时不允许偏移出界
  assert.deepEqual(
    clampDetailModalOffset({ x: 80, y: 60 }, { width: 1590, height: 890 }, 1600, 900, 8),
    { x: 0, y: 0 }
  );
});

test('shouldInlineHeaderNav reacts to modal drag offset near viewport edge', () => {
  // 1600 宽视口、1200 宽弹窗：居中时单侧余量 200 >= 70，外侧箭头放得下
  assert.equal(shouldInlineHeaderNav(1200, 1600, false, 0), false);
  // 向右拖 150px 后，右侧余量只剩 50 < 70，自动收敛到顶栏
  assert.equal(shouldInlineHeaderNav(1200, 1600, false, 150), true);
});
