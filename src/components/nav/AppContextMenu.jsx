import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import IconGlyph from '@/components/nav/IconGlyph';

// 距离视口边缘留出的安全距离
const EDGE = 8;

/**
 * 桌面右键菜单外壳：定位到鼠标点，超出视口时自动翻边，
 * 点击外部 / Esc / 滚动 / 窗口尺寸变化时关闭。挂在 body 上，可与设置抽屉、应用库弹窗同层级。
 */
export const ContextMenu = ({ x, y, flipUpTo = null, title, onClose, children }) => {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // offsetWidth/Height 不受入场动画 scale 影响，避免算出的可用空间偏大导致贴边裁切
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = x;
    if (left + width > vw - EDGE) left = Math.max(EDGE, vw - EDGE - width);

    // flipUpTo：底部 Dock 右键时菜单从面板上边缘向上展开，不盖住图标；
    // 上方也放不下（Dock 被拖到屏幕顶部）时退回向下展开
    let top = y;
    if (flipUpTo != null && flipUpTo - height >= EDGE) {
      top = Math.min(y, flipUpTo) - height;
    } else if (top + height > vh - EDGE) {
      top = y - height - 4 >= EDGE ? y - height - 4 : Math.max(EDGE, vh - EDGE - height);
    }

    setPos({ left, top });
  }, [x, y, flipUpTo]);

  useEffect(() => {
    // 菜单展开时先收掉 Dock 悬浮提示，避免提示条压在菜单上
    document.body.classList.add('has-ctx-menu');
    return () => document.body.classList.remove('has-ctx-menu');
  }, []);

  useEffect(() => {
    const onPointerDown = (event) => {
      if (ref.current?.contains(event.target)) return;
      onClose();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    const onViewportChange = () => onClose();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="ctx-menu glass-panel"
      role="menu"
      aria-label={title}
      style={pos ? { left: pos.left, top: pos.top } : { left: x, top: y, visibility: 'hidden' }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {children}
    </div>,
    document.body
  );
};

export const MenuItem = ({ icon: Icon, label, hint, danger = false, disabled = false, onClick }) => (
  <button
    type="button"
    role="menuitem"
    className={`ctx-item${danger ? ' is-danger' : ''}`}
    disabled={disabled}
    onClick={onClick}
  >
    <span className="ctx-item-icon">{Icon ? <Icon size={15} strokeWidth={1.8} /> : null}</span>
    <span className="ctx-item-label">{label}</span>
    {hint ? <span className="ctx-item-hint">{hint}</span> : null}
  </button>
);

export const MenuSeparator = () => <div className="ctx-sep" role="separator" />;

export const MenuHeader = ({ app, note }) => (
  <div className="ctx-head">
    {app ? <IconGlyph app={app} size={18} /> : null}
    <span className="ctx-head-meta">
      <span className="ctx-head-name">{app ? app.name : note}</span>
      {app ? <span className="ctx-head-sub">{app.zone === 'dock' ? 'Dock' : '主导航'}</span> : null}
    </span>
  </div>
);

export default ContextMenu;
