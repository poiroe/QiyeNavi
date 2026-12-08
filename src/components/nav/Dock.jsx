import React, { useEffect, useMemo, useRef, useState } from 'react';
import IconGlyph from '@/components/nav/IconGlyph';
import { useDragStore, useIconDragSource } from '@/components/nav/useIconDragSource';
import { registerZone, shiftOffset } from '@/lib/iconDrag';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// 放大镜：峰值倍率与影响半径都往回收，图标放大后仍留在 Dock 内边距里，不顶到面板边缘
const MAX_MAGNIFY = 0.14;
const MAGNIFY_RADIUS = 56;

const DockItem = ({ app, index, size, shift, disabled, onOpen, onMenu, scale }) => {
  const source = useIconDragSource({ app, zone: 'dock', index, disabled });
  const iconSize = Math.round(size * 0.84);

  return (
    <div
      data-zone-item=""
      data-index={index}
      className="dock-item"
      style={{
        width: size,
        height: size,
        transform: source.dragging
          ? 'translateY(-6px) scale(1.12)'
          : `translate(${shift.dx}px, ${shift.dy}px) scale(${scale})`,
        transition: source.dragging ? 'none' : 'transform 150ms cubic-bezier(0.25, 0.9, 0.3, 1)',
        opacity: source.dragging ? 0.4 : 1,
        zIndex: source.dragging ? 10 : 'auto',
        transformOrigin: 'bottom center',
        touchAction: source.touchAction,
      }}
      onPointerDown={source.onPointerDown}
      onContextMenu={(event) => {
        if (source.dragging) {
          event.preventDefault();
          return;
        }
        onMenu?.(app, event, 'dock');
      }}
    >
      <button
        type="button"
        className="dock-item-inner"
        title={app.name}
        onClick={() => {
          if (source.suppressed()) return;
          onOpen(app);
        }}
      >
        <IconGlyph app={app} size={iconSize} />
        <span className="dock-tooltip">{app.name}</span>
      </button>
    </div>
  );
};

const Dock = ({ apps, disabled = false, onOpen, onAppMenu }) => {
  const ref = useRef(null);
  const drag = useDragStore();
  const [viewport, setViewport] = useState(() => (typeof window === 'undefined' ? 1024 : window.innerWidth));
  const [pointerX, setPointerX] = useState(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    registerZone('dock', element);
    return () => registerZone('dock', null);
  }, []);

  useEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const gap = viewport < 480 ? 3 : 8;

  const itemSize = useMemo(() => {
    const available = Math.min(viewport - 40, 620);
    const count = Math.max(1, apps.length);
    const fitted = Math.floor((available - 20 - (count - 1) * gap) / count);
    return clamp(fitted || 46, 28, 52);
  }, [viewport, apps.length, gap]);

  const hover = drag.hover;
  const activeOnDock = Boolean(drag.session) && hover?.zone === 'dock';

  const shiftFor = (index) => {
    if (!drag.session || !hover || hover.zone !== 'dock') return { dx: 0, dy: 0 };
    return shiftOffset({
      index,
      fromIndex: drag.session.zone === 'dock' ? drag.session.index : apps.length,
      target: hover.index,
      cols: Math.max(1, apps.length),
      cellWidth: itemSize + gap,
      cellHeight: 0,
      insert: drag.session.zone !== 'dock',
    });
  };

  const scaleFor = (index) => {
    if (drag.session || pointerX == null) return 1;
    const element = ref.current;
    if (!element) return 1;
    const items = element.querySelectorAll('[data-zone-item]');
    const node = items[index];
    if (!node) return 1;
    const rect = node.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const distance = Math.abs(pointerX - center);
    return 1 + MAX_MAGNIFY * Math.exp(-Math.pow(distance / MAGNIFY_RADIUS, 2));
  };

  return (
    <div className={`dock-wrap ${activeOnDock ? 'dock-drop' : ''}`} data-drop-active={activeOnDock ? 'true' : 'false'}>
      <div
        ref={ref}
        className="dock glass-panel"
        style={{ padding: 10, gap }}
        onPointerMove={(event) => {
          if (event.pointerType === 'touch') return;
          setPointerX(event.clientX);
        }}
        onPointerLeave={() => setPointerX(null)}
      >
        {apps.length ? (
          apps.map((app, index) => (
            <DockItem
              key={app.id}
              app={app}
              index={index}
              size={itemSize}
              shift={shiftFor(index)}
              scale={scaleFor(index)}
              disabled={disabled}
              onOpen={onOpen}
              onMenu={onAppMenu}
            />
          ))
        ) : (
          <span className="dock-empty">把主导航区的图标拖进来</span>
        )}
      </div>
    </div>
  );
};

export default Dock;
