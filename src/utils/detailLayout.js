/**
 * 错题详情弹窗（Detail Modal）缩放、双栏分隔比例与内部框体按比例联动计算工具。
 */

export const DETAIL_LAYOUT_LS_KEY = 'mnb_detail_layout_v1';
export const DEFAULT_SPLIT_RATIO = 0.46;
export const MIN_SPLIT_RATIO = 0.30;
export const MAX_SPLIT_RATIO = 0.68;

export const MIN_MODAL_WIDTH = 760;
export const MIN_MODAL_HEIGHT = 500;
export const MODAL_VIEWPORT_MARGIN = 24;
export const MAXIMIZED_VIEWPORT_MARGIN = 16;
export const OUTER_NAV_CLEARANCE = 140;

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeViewport(vw, vh) {
  const safeW = Number.isFinite(vw) && vw > 0 ? vw : 1440;
  const safeH = Number.isFinite(vh) && vh > 0 ? vh : 900;
  return { vw: safeW, vh: safeH };
}

export function getDefaultDetailModalSize(vw, vh) {
  const safe = normalizeViewport(vw, vh);
  const rawW = Math.round(Math.min(safe.vw * 0.94, 1400));
  const rawH = Math.round(Math.min(safe.vh * 0.90, 920));
  return clampDetailModalSize({ width: rawW, height: rawH }, safe.vw, safe.vh);
}

export function getMaximizedDetailModalSize(vw, vh) {
  const safe = normalizeViewport(vw, vh);
  return {
    width: Math.max(320, Math.round(safe.vw - MAXIMIZED_VIEWPORT_MARGIN)),
    height: Math.max(320, Math.round(safe.vh - MAXIMIZED_VIEWPORT_MARGIN)),
  };
}

export function clampDetailModalSize(size, vw, vh) {
  const safe = normalizeViewport(vw, vh);
  const maxW = Math.max(320, Math.round(safe.vw - MODAL_VIEWPORT_MARGIN));
  const maxH = Math.max(320, Math.round(safe.vh - MODAL_VIEWPORT_MARGIN));
  const minW = Math.min(MIN_MODAL_WIDTH, maxW);
  const minH = Math.min(MIN_MODAL_HEIGHT, maxH);
  const inputW = Number(size?.width);
  const inputH = Number(size?.height);
  return {
    width: Math.round(clamp(Number.isFinite(inputW) ? inputW : maxW, minW, maxW)),
    height: Math.round(clamp(Number.isFinite(inputH) ? inputH : maxH, minH, maxH)),
  };
}

/**
 * 居中弹窗边缘/角落拖拽：按 2 * delta 对称扩缩宽高，使被拖拽边缘 1:1 紧贴光标。
 */
export function computeResizedModalSize(startSize, deltaX, deltaY, direction, vw, vh) {
  const base = clampDetailModalSize(startSize, vw, vh);
  const dx = Number.isFinite(deltaX) ? deltaX : 0;
  const dy = Number.isFinite(deltaY) ? deltaY : 0;
  const dir = String(direction || '');

  let nextW = base.width;
  let nextH = base.height;

  if (dir.includes('e')) nextW += dx * 2;
  if (dir.includes('w')) nextW -= dx * 2;
  if (dir.includes('s')) nextH += dy * 2;
  if (dir.includes('n')) nextH -= dy * 2;

  return clampDetailModalSize({ width: nextW, height: nextH }, vw, vh);
}

export function computeSplitRatio(clientX, containerLeft, containerWidth) {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return DEFAULT_SPLIT_RATIO;
  }
  const safeX = Number.isFinite(clientX) ? clientX : containerLeft + containerWidth * DEFAULT_SPLIT_RATIO;
  const raw = (safeX - containerLeft) / containerWidth;
  return Number(clamp(raw, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO).toFixed(4));
}

/**
 * 根据当前弹窗总高度，按比例联动内部原题图、AI 思路折叠高度、我的解答高度与题干预览高度。
 */
export function computeProportionalMetrics(modalHeight) {
  const safeH = Number.isFinite(modalHeight) && modalHeight > 0 ? modalHeight : 800;
  const bodyHeight = Math.max(260, Math.round(safeH - 118));
  return {
    bodyHeight,
    imgCardMinHeight: Math.round(clamp(bodyHeight * 0.42, 180, 560)),
    imgMaxHeight: Math.round(clamp(bodyHeight * 0.56, 200, 680)),
    summaryCollapseHeight: Math.round(clamp(bodyHeight * 0.60, 280, 760)),
    solutionMinHeight: Math.round(clamp(bodyHeight * 0.17, 96, 240)),
    ocrPreviewMaxHeight: Math.round(clamp(bodyHeight * 0.36, 160, 480)),
  };
}

export function shouldInlineHeaderNav(modalWidth, viewportWidth, maximized, offsetX = 0) {
  if (maximized) return true;
  const safeW = Number.isFinite(modalWidth) ? modalWidth : 0;
  const safeVw = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  const safeOffsetX = Number.isFinite(offsetX) ? Math.abs(offsetX) : 0;
  const sideClearance = (safeVw - safeW) / 2 - safeOffsetX;
  return sideClearance < OUTER_NAV_CLEARANCE / 2;
}

/**
 * 钳制错题弹窗在桌面端居中基准上的自由拖动偏移量，确保四边不超出视口边界。
 */
export function clampDetailModalOffset(offset, modalSize, vw, vh, margin = 8) {
  const safe = normalizeViewport(vw, vh);
  const safeMargin = Number.isFinite(margin) ? margin : 8;
  const w = Number.isFinite(Number(modalSize?.width)) ? Number(modalSize.width) : 0;
  const h = Number.isFinite(Number(modalSize?.height)) ? Number(modalSize.height) : 0;
  const maxX = Math.max(0, Math.floor((safe.vw - w) / 2) - safeMargin);
  const maxY = Math.max(0, Math.floor((safe.vh - h) / 2) - safeMargin);
  const rawX = Number(offset?.x);
  const rawY = Number(offset?.y);
  return {
    x: Math.round(clamp(Number.isFinite(rawX) ? rawX : 0, -maxX, maxX)),
    y: Math.round(clamp(Number.isFinite(rawY) ? rawY : 0, -maxY, maxY)),
  };
}

export function computeDraggedModalOffset(startOffset, deltaX, deltaY, modalSize, vw, vh, margin = 8) {
  const sx = Number.isFinite(Number(startOffset?.x)) ? Number(startOffset.x) : 0;
  const sy = Number.isFinite(Number(startOffset?.y)) ? Number(startOffset.y) : 0;
  const dx = Number.isFinite(deltaX) ? deltaX : 0;
  const dy = Number.isFinite(deltaY) ? deltaY : 0;
  return clampDetailModalOffset({ x: sx + dx, y: sy + dy }, modalSize, vw, vh, margin);
}

/**
 * 计算大图预览窗适应屏幕的初始缩放倍率：
 * 普通模式占满 92vw；桌面端靠左悬浮模式（floatingLeft=true）限制在左半屏以让出右侧解题区域。
 */
export function computePreviewFitScale(imgW, imgH, vw, vh, floatingLeft = false) {
  const w = Number.isFinite(imgW) && imgW > 0 ? imgW : 1;
  const h = Number.isFinite(imgH) && imgH > 0 ? imgH : 1;
  const safe = normalizeViewport(vw, vh);

  const maxW =
    floatingLeft && safe.vw >= 1024
      ? Math.max(240, Math.min(safe.vw * 0.48, 860) - 28)
      : Math.max(240, safe.vw * 0.92 - 24);
  const maxH = Math.max(200, safe.vh * 0.92 - 116 - 24);
  return Math.min(maxW / w, maxH / h, 1);
}

/**
 * 计算水平居中容器中预览窗靠左停靠时的 translateX 偏移值。
 */
export function computeFloatingLeftOffset(dialogW, vw, margin = 16) {
  if (!Number.isFinite(dialogW) || !Number.isFinite(vw) || dialogW <= 0 || vw <= 0) {
    return 0;
  }
  const safeMargin = Number.isFinite(margin) ? margin : 16;
  if (dialogW >= vw - safeMargin * 2) return 0;
  return -Math.max(0, Math.round((vw - dialogW) / 2 - safeMargin));
}

export function loadSavedDetailLayout(storage) {
  const fallback = { width: null, height: null, maximized: false, splitRatio: DEFAULT_SPLIT_RATIO };
  if (!storage || typeof storage.getItem !== 'function') return fallback;
  try {
    const raw = storage.getItem(DETAIL_LAYOUT_LS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;

    const w = Number(parsed.width);
    const h = Number(parsed.height);
    const hasSize = Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0;
    const ratio = Number(parsed.splitRatio);

    return {
      width: hasSize ? Math.round(w) : null,
      height: hasSize ? Math.round(h) : null,
      maximized: Boolean(parsed.maximized),
      splitRatio: Number.isFinite(ratio)
        ? Number(clamp(ratio, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO).toFixed(4))
        : DEFAULT_SPLIT_RATIO,
    };
  } catch {
    return fallback;
  }
}

export function saveDetailLayout(storage, state) {
  if (!storage || typeof storage.setItem !== 'function' || !state) return;
  try {
    const payload = {
      width: Number.isFinite(Number(state.width)) && Number(state.width) > 0 ? Math.round(Number(state.width)) : null,
      height: Number.isFinite(Number(state.height)) && Number(state.height) > 0 ? Math.round(Number(state.height)) : null,
      maximized: Boolean(state.maximized),
      splitRatio: Number.isFinite(Number(state.splitRatio))
        ? Number(clamp(Number(state.splitRatio), MIN_SPLIT_RATIO, MAX_SPLIT_RATIO).toFixed(4))
        : DEFAULT_SPLIT_RATIO,
    };
    storage.setItem(DETAIL_LAYOUT_LS_KEY, JSON.stringify(payload));
  } catch {
    // 忽略隐私模式或配额限制异常
  }
}
