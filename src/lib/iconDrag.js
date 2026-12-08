/**
 * 跨区域图标拖拽的共享状态：
 * 主导航图标区、Dock 都注册为 drop zone，拖动中的浮层由 Home 渲染。
 * 这里只负责"状态 + 命中测试"，具体提交逻辑由页面注册的 dropHandler 完成。
 */

const zones = new Map();
const listeners = new Set();

let state = { session: null, hover: null };
let dropHandler = null;
let lastDragEndAt = 0;

const emit = () => {
  for (const listener of listeners) listener();
};

export const subscribeDrag = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const getDragState = () => state;

export const registerZone = (zone, element) => {
  if (element) zones.set(zone, element);
  else zones.delete(zone);
};

export const setDropHandler = (handler) => {
  dropHandler = handler;
};

export const isDragging = () => Boolean(state.session);

export const draggedRecently = () => Date.now() - lastDragEndAt < 350;

const zoneItems = (element, zoneRect) => {
  const nodes = element.querySelectorAll('[data-zone-item]');
  return Array.from(nodes)
    .map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        index: Number(node.getAttribute('data-index')),
        cx: rect.left + rect.width / 2,
        cy: rect.top + rect.height / 2,
        halfHeight: rect.height / 2,
        visible:
          rect.right > zoneRect.left &&
          rect.left < zoneRect.right &&
          rect.bottom > zoneRect.top &&
          rect.top < zoneRect.bottom,
      };
    })
    .filter((item) => Number.isFinite(item.index) && item.visible);
};

const computeHover = (pointer) => {
  for (const [zone, element] of zones.entries()) {
    if (!element || !element.isConnected) continue;
    const rect = element.getBoundingClientRect();
    const pad = 10;
    if (
      pointer.x < rect.left - pad ||
      pointer.x > rect.right + pad ||
      pointer.y < rect.top - pad ||
      pointer.y > rect.bottom + pad
    ) {
      continue;
    }

    const items = zoneItems(element, rect);
    if (!items.length) return { zone, index: 0 };

    const tolerance = Math.min(38, Math.max(...items.map((item) => item.halfHeight)));
    // 分页 / 滚动时只有可见项参与计算，用最小索引作为基准换算回全局序号
    const baseIndex = Math.min(...items.map((item) => item.index));
    let before = 0;
    for (const item of items) {
      if (
        item.cy < pointer.y - tolerance ||
        (Math.abs(item.cy - pointer.y) <= tolerance && item.cx < pointer.x)
      ) {
        before += 1;
      }
    }
    return { zone, index: Math.min(baseIndex + before, baseIndex + items.length) };
  }
  return null;
};

export const startDrag = ({ app, zone, index, pointer }) => {
  state = {
    session: { app, zone, index, pointer, startedAt: Date.now() },
    hover: { zone, index },
  };
  emit();
};

export const moveDrag = (pointer) => {
  if (!state.session) return;
  const session = { ...state.session, pointer };
  const hover = computeHover(pointer) || state.hover;
  state = { session, hover };
  emit();
};

export const cancelDrag = () => {
  if (!state.session) return;
  lastDragEndAt = Date.now();
  state = { session: null, hover: null };
  emit();
};

export const endDrag = () => {
  if (!state.session) return;
  const session = state.session;
  const hover = computeHover(session.pointer) || null;
  lastDragEndAt = Date.now();
  state = { session: null, hover: null };
  emit();
  if (hover && dropHandler) dropHandler({ ...session, to: hover });
};

/** 拖拽过程中用于计算"其余图标让位"的偏移（按行主序网格） */
export const shiftOffset = ({ index, fromIndex, target, cols, cellWidth, cellHeight, insert }) => {
  let next = index;
  if (insert) {
    if (index >= target) next = index + 1;
  } else if (fromIndex < target) {
    if (index > fromIndex && index <= target) next = index - 1;
  } else if (fromIndex > target) {
    if (index >= target && index < fromIndex) next = index + 1;
  }
  if (next === index) return { dx: 0, dy: 0 };
  const dx = ((next % cols) - (index % cols)) * cellWidth;
  const dy = (Math.floor(next / cols) - Math.floor(index / cols)) * cellHeight;
  return { dx, dy };
};
