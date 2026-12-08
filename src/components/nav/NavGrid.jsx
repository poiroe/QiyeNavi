import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import IconGlyph from '@/components/nav/IconGlyph';
import { useDragStore, useIconDragSource } from '@/components/nav/useIconDragSource';
import { registerZone, shiftOffset } from '@/lib/iconDrag';

const GAP = 10;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const NavTile = ({ app, index, iconSize, width, height, shift, disabled, onOpen, onMenu }) => {
  const source = useIconDragSource({ app, zone: 'nav', index, disabled });
  const dragging = source.dragging;

  return (
    <div
      data-zone-item=""
      data-index={index}
      className="nav-tile"
      style={{
        width,
        height,
        transform: dragging ? 'scale(1.06)' : `translate(${shift.dx}px, ${shift.dy}px)`,
        transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.4, 0, 0.2, 1)',
        opacity: dragging ? 0.35 : 1,
        zIndex: dragging ? 5 : 'auto',
        touchAction: source.touchAction,
      }}
      onPointerDown={source.onPointerDown}
      onContextMenu={(event) => {
        if (dragging) {
          event.preventDefault();
          return;
        }
        onMenu?.(app, event, 'nav');
      }}
    >
      <button
        type="button"
        className="nav-tile-inner"
        onClick={() => {
          if (source.suppressed()) return;
          onOpen(app);
        }}
        title={app.name}
      >
        <span className="nav-tile-glyph">
          <IconGlyph app={app} size={iconSize} />
        </span>
        <span className="nav-tile-label">{app.name}</span>
      </button>
    </div>
  );
};

const NavGrid = ({ apps, mode, disabled = false, onOpen, onOpenLibrary, onAppMenu }) => {
  const viewportRef = useRef(null);
  const scrollRef = useRef(null);
  const [box, setBox] = useState({ width: 720, height: 280 });
  const [page, setPage] = useState(0);
  // bottom: 内容超出可视区；top: 已离开顶部，需要把上边缘也羽化
  const [fade, setFade] = useState({ bottom: false, top: false });
  const drag = useDragStore();
  const swipeRef = useRef(null);
  const wheelRef = useRef({ at: 0, delta: 0 });

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return undefined;
    registerZone('nav', element);
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBox({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      registerZone('nav', null);
    };
  }, []);

  const metrics = useMemo(() => {
    const width = Math.max(240, box.width);
    const height = Math.max(120, box.height);
    const cols = clamp(Math.floor((width + GAP) / (86 + GAP)), 2, 8);
    const slotWidth = (width - (cols - 1) * GAP) / cols;
    const iconSize = clamp(Math.round(slotWidth * 0.62), 40, 58);
    const rowHeight = iconSize + 32;
    const rows = Math.max(1, Math.floor((height + GAP) / (rowHeight + GAP)));
    const perPage = Math.max(1, cols * rows);
    return { cols, slotWidth, iconSize, rowHeight, rows, perPage };
  }, [box.width, box.height]);

  const totalCells = apps.length + 1; // 末尾是"添加"格子
  const pageCount = Math.max(1, Math.ceil(totalCells / metrics.perPage));
  const safePage = clamp(page, 0, pageCount - 1);

  useEffect(() => {
    setPage((current) => clamp(current, 0, pageCount - 1));
  }, [pageCount]);

  // 纵向滚动模式：内容超出时底部羽化；离开顶部后上边缘也羽化，
  // 否则滚下去的图标会在容器顶边被硬裁切，出现一条生硬的亮边
  useEffect(() => {
    if (mode !== 'scroll') {
      setFade({ bottom: false, top: false });
      return undefined;
    }
    const element = scrollRef.current;
    if (!element) return undefined;
    const check = () => {
      const overflows = element.scrollHeight > element.clientHeight + 4;
      const next = { bottom: overflows, top: overflows && element.scrollTop > 4 };
      // 滚动事件很密集，状态没变时不要触发整块网格重渲染
      setFade((prev) => (prev.bottom === next.bottom && prev.top === next.top ? prev : next));
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    // 内容高度变化（增删图标、列数变化）也要重新判断
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener('scroll', check, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', check);
    };
  }, [mode, apps.length, metrics.perPage]);

  // 分页模式：一次滚轮只翻一页（带节流）
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || mode !== 'page') return undefined;
    const onWheel = (event) => {
      event.preventDefault();
      const state = wheelRef.current;
      state.delta += event.deltaY;
      const now = Date.now();
      if (now - state.at < 380) return;
      if (Math.abs(state.delta) < 10) return;
      const dir = state.delta > 0 ? 1 : -1;
      state.at = now;
      state.delta = 0;
      setPage((current) => clamp(current + dir, 0, pageCount - 1));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [mode, pageCount]);

  // 分页模式：拖着图标停在左右边缘 0.5 秒自动翻页
  useEffect(() => {
    if (mode !== 'page' || !drag.session || drag.hover?.zone !== 'nav') return undefined;
    const element = viewportRef.current;
    if (!element) return undefined;
    const rect = element.getBoundingClientRect();
    const pointer = drag.session.pointer;
    let dir = 0;
    if (pointer.x < rect.left + 44) dir = -1;
    else if (pointer.x > rect.right - 44) dir = 1;
    if (!dir) return undefined;
    const timer = setTimeout(() => {
      setPage((current) => clamp(current + dir, 0, pageCount - 1));
    }, 500);
    return () => clearTimeout(timer);
  }, [mode, drag.session, drag.hover, pageCount]);

  const hover = drag.hover;
  const activeOnNav = Boolean(drag.session) && hover?.zone === 'nav';

  const shiftFor = (index) => {
    if (!drag.session || !hover || hover.zone !== 'nav') return { dx: 0, dy: 0 };
    const fromZone = drag.session.zone;
    const fromIndex = drag.session.index;
    const samePage = (i) => Math.floor(i / metrics.perPage) === Math.floor(index / metrics.perPage);
    if (fromZone === 'nav' && !samePage(fromIndex)) return { dx: 0, dy: 0 };
    if (!samePage(hover.index === totalCells ? totalCells - 1 : hover.index)) return { dx: 0, dy: 0 };
    return shiftOffset({
      index,
      fromIndex: fromZone === 'nav' ? fromIndex : totalCells,
      target: hover.index,
      cols: metrics.cols,
      cellWidth: metrics.slotWidth + GAP,
      cellHeight: metrics.rowHeight + GAP,
      insert: fromZone !== 'nav',
    });
  };

  const renderAddTile = (key) => (
    <div
      key={key}
      data-no-drag=""
      className="nav-tile"
      style={{ width: metrics.slotWidth, height: metrics.rowHeight }}
    >
      <button type="button" className="nav-tile-inner" onClick={onOpenLibrary}>
        <span className="nav-add-glyph" style={{ width: metrics.iconSize, height: metrics.iconSize }}>
          <Plus size={Math.round(metrics.iconSize * 0.45)} />
        </span>
        <span className="nav-tile-label">添加</span>
      </button>
    </div>
  );

  const gridStyle = {
    gridTemplateColumns: `repeat(${metrics.cols}, minmax(0, 1fr))`,
    gap: `${GAP}px`,
  };

  return (
    <div
      className={`nav-grid ${activeOnNav ? 'nav-grid-drop' : ''}`}
      data-drop-active={activeOnNav ? 'true' : 'false'}
    >
      <div ref={viewportRef} className="nav-viewport" style={{ touchAction: 'pan-y' }}>
        {mode === 'page' ? (
          <div
            className="nav-track"
            style={{
              width: '100%',
              transform: `translateX(-${safePage * 100}%)`,
            }}
            onPointerDown={(event) => {
              if (event.pointerType !== 'touch') return;
              swipeRef.current = { x: event.clientX, y: event.clientY };
            }}
            onPointerUp={(event) => {
              const start = swipeRef.current;
              swipeRef.current = null;
              if (!start || drag.session) return;
              const dx = event.clientX - start.x;
              const dy = event.clientY - start.y;
              if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy)) return;
              setPage((current) => clamp(current + (dx < 0 ? 1 : -1), 0, pageCount - 1));
            }}
            onPointerCancel={() => {
              swipeRef.current = null;
            }}
          >
            {Array.from({ length: pageCount }).map((_, pageIndex) => {
              const start = pageIndex * metrics.perPage;
              const items = apps.slice(start, start + metrics.perPage);
              const isLast = pageIndex === pageCount - 1;
              return (
                <div className="nav-page" key={`page-${pageIndex}`}>
                  <div className="nav-page-grid" style={gridStyle}>
                    {items.map((app, localIndex) => {
                      const index = start + localIndex;
                      return (
                        <NavTile
                          key={app.id}
                          app={app}
                          index={index}
                          iconSize={metrics.iconSize}
                          width={metrics.slotWidth}
                          height={metrics.rowHeight}
                          shift={shiftFor(index)}
                          disabled={disabled}
                          onOpen={onOpen}
                          onMenu={onAppMenu}
                        />
                      );
                    })}
                    {isLast ? renderAddTile('add-tile') : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            ref={scrollRef}
            className={`nav-scroll no-scrollbar ${fade.top ? 'fade-top' : ''} ${fade.bottom ? 'fade-bottom' : ''}`}
            style={{ touchAction: 'pan-y' }}
          >
            <div className="nav-page-grid" style={gridStyle}>
              {apps.map((app, index) => (
                <NavTile
                  key={app.id}
                  app={app}
                  index={index}
                  iconSize={metrics.iconSize}
                  width={metrics.slotWidth}
                  height={metrics.rowHeight}
                  shift={shiftFor(index)}
                  disabled={disabled}
                  onOpen={onOpen}
                  onMenu={onAppMenu}
                />
              ))}
              {renderAddTile('add-tile')}
            </div>
          </div>
        )}
      </div>

      {mode === 'page' && pageCount > 1 ? (
        <div className="nav-dots">
          {Array.from({ length: pageCount }).map((_, index) => (
            <button
              key={`dot-${index}`}
              type="button"
              className={`nav-dot ${index === safePage ? 'is-active' : ''}`}
              aria-label={`第 ${index + 1} 页`}
              onClick={() => setPage(index)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
};

export default NavGrid;
