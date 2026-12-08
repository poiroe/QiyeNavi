import { useEffect, useRef, useState } from 'react';
import {
  cancelDrag,
  draggedRecently,
  endDrag,
  getDragState,
  moveDrag,
  startDrag,
  subscribeDrag,
} from '@/lib/iconDrag';

export const useDragStore = () => {
  const [state, setState] = useState(getDragState);
  useEffect(() => subscribeDrag(() => setState(getDragState())), []);
  return state;
};

/**
 * 图标拖拽手势：
 * 电脑端按住直接拖（移动超过 6px 视为拖拽），手机端长按 0.5 秒进入拖拽。
 */
export const useIconDragSource = ({ app, zone, index, disabled = false }) => {
  const [dragging, setDragging] = useState(false);
  const pressRef = useRef(null);
  const timerRef = useRef(null);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const removeListeners = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };

  const begin = (pointer) => {
    if (!pressRef.current || pressRef.current.dragging) return;
    pressRef.current.dragging = true;
    setDragging(true);
    startDrag({ app, zone, index, pointer });
    document.body.classList.add('is-icon-dragging');
  };

  const finishPress = () => {
    pressRef.current = null;
    setDragging(false);
    document.body.classList.remove('is-icon-dragging');
    removeListeners();
  };

  function onMove(event) {
    const press = pressRef.current;
    if (!press) return;
    const pointer = { x: event.clientX, y: event.clientY };

    if (!press.dragging) {
      const distance = Math.hypot(pointer.x - press.x, pointer.y - press.y);
      if (press.type === 'touch') {
        if (distance > 10) {
          clearTimer();
          finishPress();
        }
        return;
      }
      if (distance > 6) begin(pointer);
      return;
    }

    event.preventDefault();
    moveDrag(pointer);
  }

  function onUp() {
    const press = pressRef.current;
    clearTimer();
    if (press?.dragging) endDrag();
    finishPress();
  }

  function onCancel() {
    const press = pressRef.current;
    clearTimer();
    if (press?.dragging) cancelDrag();
    finishPress();
  }

  const onPointerDown = (event) => {
    if (disabled) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target.closest('[data-no-drag]')) return;
    if (pressRef.current) return;

    const pointer = { x: event.clientX, y: event.clientY };
    pressRef.current = { ...pointer, type: event.pointerType, dragging: false };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);

    if (event.pointerType === 'touch') {
      timerRef.current = setTimeout(() => begin(pointer), 500);
    }
  };

  useEffect(
    () => () => {
      clearTimer();
      removeListeners();
      if (pressRef.current?.dragging) cancelDrag();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  return {
    dragging,
    onPointerDown,
    onContextMenu: (event) => {
      if (dragging) event.preventDefault();
    },
    suppressed: draggedRecently,
    touchAction: zone === 'dock' ? 'none' : 'pan-y',
  };
};
