import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ExternalLink,
  Move,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import WeatherBand from '@/components/home/WeatherBand';
import SearchBar from '@/components/home/SearchBar';
import BackgroundFade from '@/components/home/BackgroundFade';
import BackgroundRefresh from '@/components/home/BackgroundRefresh';
import { BG_FALLBACK, resolveTone, useBackgroundUrl } from '@/components/home/useBackground';
import NavGrid from '@/components/nav/NavGrid';
import Dock from '@/components/nav/Dock';
import IconGlyph from '@/components/nav/IconGlyph';
import AppLibraryDialog from '@/components/nav/AppLibraryDialog';
import { ContextMenu, MenuHeader, MenuItem, MenuSeparator } from '@/components/nav/AppContextMenu';
import SettingsDrawer from '@/components/settings/SettingsDrawer';
import DraggableWidget from '@/components/DraggableWidget';
import PomodoroTimer from '@/components/PomodoroTimer';
import GitHubUsageHeatmap from '@/components/GitHubUsageHeatmap';
import TodoWidget from '@/components/TodoWidget';

import { useUserState } from '@/lib/UserStateContext';
import {
  DOCK_LIMIT,
  DEFAULT_LAYOUT,
  MAX_SCALE,
  MIN_SCALE,
  TEXT_STYLE_KEYS,
  ZONE_KEYS,
  ZONE_LABELS,
  mergeZones,
  zoneApps,
} from '@/lib/defaultState';
import { buildTextShadow } from '@/lib/textShadow';
import { loadTable, pickStyle, sampleBehind, TEXT_COLORS } from '@/utils/wallpaperContrast';
import { useDragStore } from '@/components/nav/useIconDragSource';
import { setDropHandler } from '@/lib/iconDrag';
import { clearIconCache, prefetchIcons } from '@/lib/iconCache';
import { recordUsageEvent } from '@/lib/usageEvents';
import { api } from '@/lib/api';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// 透明度按百分比存（0–100），下发给 CSS 时换算成 0–1 的 opacity
const clamp01 = (percent, fallback = 100) => {
  const n = Number(percent);
  const value = Number.isFinite(n) ? n : fallback;
  return Math.min(1, Math.max(0, value / 100));
};

const Home = ({ onLogout }) => {
  const { data, update, flush } = useUserState();
  const { apps, settings, todos } = data;

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // 应用库打开时的落地页：直接编辑某个应用 / 直接进「添加」
  const [libraryEdit, setLibraryEdit] = useState(null);
  const [libraryStart, setLibraryStart] = useState('list');
  const [editing, setEditing] = useState(false);
  // 右键菜单：{ x, y, app, zone }，app 为空表示在空白桌面右键
  const [menu, setMenu] = useState(null);
  // 进入搜索栏时壁纸推近（纯视觉，不参与存档）
  const [searching, setSearching] = useState(false);
  // 时间区文字取向：按壁纸实测亮度算，未算出前先按白字兜底
  const [wallpaperInfo, setWallpaperInfo] = useState({ cls: 'on-dark' });
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === 'undefined' ? 1280 : window.innerWidth,
    height: typeof window === 'undefined' ? 800 : window.innerHeight,
    touch: typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  }));

  const drag = useDragStore();

  const clockRef = useRef(null);
  const navRef = useRef(null);
  const dockRef = useRef(null);
  const searchRef = useRef(null);
  const zoneRefs = useMemo(
    () => ({ search: searchRef, clock: clockRef, nav: navRef, dock: dockRef }),
    []
  );
  const zoneDragRef = useRef(null);
  const layoutRef = useRef(settings.layout);
  layoutRef.current = settings.layout;

  const navApps = zoneApps(apps, 'nav');
  const dockApps = zoneApps(apps, 'dock');

  const scrollMode =
    settings.scrollMode === 'auto'
      ? viewport.width < 768 || viewport.touch
        ? 'page'
        : 'scroll'
      : settings.scrollMode;

  const backgroundFixed = settings.background.mode === 'fixed';
  const background = useBackgroundUrl(
    backgroundFixed ? settings.background.url : '',
    backgroundFixed ? settings.background.tone : 'light'
  );
  const tone = resolveTone(background.tone, settings.backgroundBrightness);

  useEffect(() => {
    const onResize = () =>
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
        touch: window.matchMedia('(pointer: coarse)').matches,
      });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    prefetchIcons(apps);
    // 只在挂载时预取一次，后续新增图标由 IconGlyph 自行按需解析
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------- 时间区：按壁纸实测亮度自动切黑字 / 白字 ------------- */

  useEffect(() => {
    let cancelled = false;

    const measure = async () => {
      await loadTable();
      if (cancelled) return;

      const band = clockRef.current?.querySelector('.clock-band') || clockRef.current;
      const brightness = Math.min(2, Math.max(0.1, (Number(settings.backgroundBrightness) || 100) / 100));
      const sample = background.url ? sampleBehind(band, background.url, brightness) : null;
      // 没有壁纸时页面是浅灰渐变，固定黑字；有壁纸但查不到亮度表（外部直链）按白字处理
      const next = background.url ? pickStyle(sample) : { cls: 'on-light' };
      if (cancelled) return;

      if (import.meta.env.DEV) {
        console.log(
          `[wallpaper] ${background.url || '(无壁纸)'} | L=${sample ? sample.L.toFixed(3) : 'null'}` +
            ` | SD=${sample ? sample.SD.toFixed(3) : 'null'} | ${next.cls}`
        );
      }

      // 背景层是「挂载后隔两帧」才开始淡入的（见 BackgroundFade），
      // 字色也等同样的两帧再切，两者才在同一帧起跑，900ms 的交叉过渡全程对齐
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      );
      if (cancelled) return;
      setWallpaperInfo(next);
    };

    measure();
    return () => {
      cancelled = true;
    };
  }, [
    background.url,
    settings.backgroundBrightness,
    settings.layout,
    viewport.width,
    viewport.height,
  ]);

  /* --------------------------- 图标拖拽落地 --------------------------- */

  const handleDrop = useCallback(
    ({ app, zone: from, index: fromIndex, to }) => {
      if (!app || !to) return;
      const nav = zoneApps(apps, 'nav');
      const dock = zoneApps(apps, 'dock');

      if (to.zone === 'dock' && from !== 'dock' && dock.length >= DOCK_LIMIT) {
        toast('Dock 已满，最多 10 个图标');
        return;
      }

      if (to.zone === from) {
        const list = from === 'dock' ? [...dock] : [...nav];
        if (fromIndex < 0 || fromIndex >= list.length) return;
        const [item] = list.splice(fromIndex, 1);
        const insertAt = clamp(to.index > fromIndex ? to.index - 1 : to.index, 0, list.length);
        list.splice(insertAt, 0, item);
        if (from === 'dock') {
          update((prev) => ({ ...prev, apps: mergeZones(nav, list) }));
        } else {
          update((prev) => ({ ...prev, apps: mergeZones(list, dock) }));
        }
        return;
      }

      const source = from === 'dock' ? dock : nav;
      const target = to.zone === 'dock' ? dock : nav;
      if (fromIndex < 0 || fromIndex >= source.length) return;
      const [item] = source.splice(fromIndex, 1);
      target.splice(clamp(to.index, 0, target.length), 0, item);
      update((prev) => ({ ...prev, apps: mergeZones(nav, dock) }));
    },
    [apps, update]
  );

  useEffect(() => {
    setDropHandler(handleDrop);
    return () => setDropHandler(null);
  }, [handleDrop]);

  const openApp = (app) => {
    recordUsageEvent('jump');
    window.open(app.url, '_blank', 'noopener,noreferrer');
  };

  /* ----------------------------- 右键菜单 ----------------------------- */

  // 图标右键：菜单里直接编辑 / 移动 / 删除，不再需要先进应用库
  const openAppMenu = useCallback((app, event, zone) => {
    event.preventDefault();
    event.stopPropagation();
    // Dock 在屏幕底部，菜单固定从 Dock 面板上边缘往上展开，不遮挡图标
    const panel = event.currentTarget?.closest('.dock');
    const flipUpTo = panel ? panel.getBoundingClientRect().top - 8 : null;
    setMenu({ x: event.clientX, y: event.clientY, app, zone, flipUpTo });
  }, []);

  // 空白处右键：替换浏览器原生菜单（输入框内保留原生菜单，方便复制粘贴）
  const openDesktopMenu = (event) => {
    if (event.defaultPrevented) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    setMenu({ x: event.clientX, y: event.clientY, app: null, zone: null });
  };

  useEffect(() => {
    const onNativeMenu = (event) => {
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
    };
    document.addEventListener('contextmenu', onNativeMenu);
    return () => document.removeEventListener('contextmenu', onNativeMenu);
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);

  // 打开应用库：列表 / 添加 / 编辑某个应用，都在同一个面板里完成，不再套第二层弹窗
  const openLibrary = (options = {}) => {
    setLibraryEdit(options.app || null);
    setLibraryStart(options.mode === 'add' ? 'add' : 'list');
    setLibraryOpen(true);
  };

  const closeLibrary = () => {
    setLibraryOpen(false);
    setLibraryEdit(null);
    setLibraryStart('list');
  };

  const moveAppToDock = (app) => {
    if (dockApps.length >= DOCK_LIMIT) {
      toast(`Dock 已满，最多 ${DOCK_LIMIT} 个图标`);
      return;
    }
    update((prev) => ({
      ...prev,
      apps: mergeZones(
        zoneApps(prev.apps, 'nav').filter((item) => item.id !== app.id),
        [...zoneApps(prev.apps, 'dock'), app]
      ),
    }));
  };

  const moveAppToNav = (app) => {
    update((prev) => ({
      ...prev,
      apps: mergeZones(
        [...zoneApps(prev.apps, 'nav'), app],
        zoneApps(prev.apps, 'dock').filter((item) => item.id !== app.id)
      ),
    }));
  };

  const removeApp = (app) => {
    const snapshot = apps;
    update((prev) => ({ ...prev, apps: prev.apps.filter((item) => item.id !== app.id) }));
    toast(`已删除「${app.name}」`, {
      action: {
        label: '撤销',
        onClick: () => update((prev) => ({ ...prev, apps: snapshot })),
      },
    });
  };

  /* ----------------------------- 布局编辑 ----------------------------- */

  const patchSettings = (patch) =>
    update((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));

  const setZone = useCallback(
    (zone, position) =>
      update((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          layout: { ...prev.settings.layout, [zone]: position },
        },
      })),
    [update]
  );

  // 只动 scale，保留坐标（滑块拖动时每帧都会走这里，交给 update 的 1s 防抖存档）
  const setZoneScale = useCallback(
    (zone, scale) =>
      update((prev) => {
        const current = prev.settings.layout[zone] || DEFAULT_LAYOUT[zone];
        return {
          ...prev,
          settings: {
            ...prev.settings,
            layout: { ...prev.settings.layout, [zone]: { ...current, scale } },
          },
        };
      }),
    [update]
  );

  const clampZone = useCallback((zone) => {
    const element = zoneRefs[zone]?.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    let dx = 0;
    let dy = 0;

    if (rect.left < margin) dx = margin - rect.left;
    else if (rect.right > vw - margin) dx = vw - margin - rect.right;
    if (rect.top < margin) dy = margin - rect.top;
    else if (rect.bottom > vh - margin) dy = vh - margin - rect.bottom;

    const others = [];
    ZONE_KEYS.forEach((key) => {
      if (key === zone) return;
      const node = zoneRefs[key]?.current;
      if (node) others.push(node.getBoundingClientRect());
    });

    for (let pass = 0; pass < 2; pass += 1) {
      const current = {
        left: rect.left + dx,
        right: rect.right + dx,
        top: rect.top + dy,
        bottom: rect.bottom + dy,
      };
      for (const other of others) {
        const overlapX = Math.min(current.right, other.right) - Math.max(current.left, other.left);
        const overlapY = Math.min(current.bottom, other.bottom) - Math.max(current.top, other.top);
        if (overlapX <= 0 || overlapY <= 0) continue;
        const up = other.top - current.bottom - 10;
        const down = other.bottom - current.top + 10;
        if (Math.abs(up) <= Math.abs(down) && current.top + up >= margin) dy += up;
        else if (current.bottom + down <= vh - margin) dy += down;
        else if (current.top + up >= margin) dy += up;
        current.top = rect.top + dy;
        current.bottom = rect.bottom + dy;
      }
    }

    const base = layoutRef.current[zone];
    const next = {
      ...base,
      x: clamp(base.x + (dx / vw) * 100, 0, 100),
      y: clamp(base.y + (dy / vh) * 100, 0, 100),
    };
    if (Math.abs(next.x - base.x) > 0.01 || Math.abs(next.y - base.y) > 0.01) {
      setZone(zone, next);
    }
  }, [zoneRefs, setZone]);

  // 布局拖动：监听器只挂一次，状态放在 ref 里，避免闭包过期
  useEffect(() => {
    const onMove = (event) => {
      const state = zoneDragRef.current;
      if (!state) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let x = state.base.x + ((event.clientX - state.x) / vw) * 100;
      let y = state.base.y + ((event.clientY - state.y) / vh) * 100;
      if (Math.abs(x - 50) < 1.2) x = 50;
      if (Math.abs(y - 50) < 1.2) y = 50;
      setZone(state.zone, { ...state.base, x: clamp(x, 0, 100), y: clamp(y, 0, 100) });
    };
    const onUp = () => {
      const state = zoneDragRef.current;
      if (!state) return;
      zoneDragRef.current = null;
      clampZone(state.zone);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [setZone, clampZone]);

  const startZoneDrag = (zone) => (event) => {
    if (!editing) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    event.preventDefault();
    zoneDragRef.current = {
      zone,
      x: event.clientX,
      y: event.clientY,
      base: { ...settings.layout[zone] },
    };
  };

  useEffect(() => {
    if (!editing) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setEditing(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing]);

  // 窗口尺寸变化（打开/关闭控制台、拖动窗口）不再改动账号里的布局：
  // 位置是按视口百分比存的，尺寸变化时自动按比例缩放；曾在这里做 clamp 并把结果写回，
  // 导致打开控制台时区域被挤压后永久错位，关闭后也回不去。

  /* ----------------------------- 设置操作 ----------------------------- */

  const saveBackground = () => {
    if (!background.url) {
      toast('背景还在加载，请稍后再试');
      return;
    }
    patchSettings({
      background: { mode: 'fixed', url: background.url, tone: background.tone },
    });
    toast('已保存当前背景');
  };

  const restoreRandom = () => {
    patchSettings({ background: { mode: 'random', url: '', tone: 'light' } });
    toast('已恢复随机背景');
  };

  const refreshBackground = () => {
    if (backgroundFixed) {
      toast('当前是保存的固定壁纸，先在「设置 → 外观 → 恢复随机」里解开');
      return;
    }
    background.refresh();
  };

  const resetLayout = () => {
    patchSettings({
      layout: {
        search: { ...DEFAULT_LAYOUT.search },
        clock: { ...DEFAULT_LAYOUT.clock },
        nav: { ...DEFAULT_LAYOUT.nav },
        dock: { ...DEFAULT_LAYOUT.dock },
      },
    });
    toast('已恢复默认布局');
  };

  const handleClearIcons = async () => {
    await clearIconCache();
    toast('图标缓存已清除');
    prefetchIcons(apps);
  };

  const handleLogout = async () => {
    await flush();
    try {
      await api.logout();
    } catch {
      /* 网络异常也回到登录页 */
    }
    onLogout();
  };

  const zoneStyle = (zone) => {
    const item = settings.layout[zone] || DEFAULT_LAYOUT[zone];
    return {
      left: `${item.x}%`,
      top: `${item.y}%`,
      '--zone-scale': item.scale || 1,
    };
  };

  const components = settings.components || {};
  const textStyle = settings.textStyle || {};

  /* 时间区三处文字：颜色 / 透明度 / 阴影强度逐项下发。
     颜色：用户选过就用自己的，否则按壁纸实测亮度自动给黑字或白字；
     阴影：取向跟着黑/白字走（黑字配白色高光、白字配暗描边），强度再按滑块缩放 */
  const wpTone = wallpaperInfo.cls === 'on-light' ? 'light' : 'dark';
  const autoColors = TEXT_COLORS[wallpaperInfo.cls] || TEXT_COLORS['on-dark'];

  const textVars = {};
  const clockColorVars = {};
  for (const key of TEXT_STYLE_KEYS) {
    const item = textStyle[key] || {};
    clockColorVars[`--c-${key}`] = item.color || autoColors[key];
    textVars[`--o-${key}`] = clamp01(item.opacity, 100);
    const shadows = buildTextShadow(wpTone, settings.textEmboss === true, item.shadow);
    textVars[`--t-${key}`] = shadows[key];
  }

  return (
    <div
      className="home"
      data-tone={tone}
      data-emboss={settings.textEmboss ? 'true' : 'false'}
      data-searching={searching ? 'true' : undefined}
      style={textVars}
      onContextMenu={openDesktopMenu}
    >
      <BackgroundFade
        className="home-background"
        url={background.url}
        fallback={BG_FALLBACK}
        style={{
          filter: `brightness(${settings.backgroundBrightness}%) blur(${settings.backgroundBlur}px)`,
        }}
      />

      <div className="home-stage">
        <div
          ref={searchRef}
          className="layout-zone search-zone"
          data-editing={editing ? 'true' : 'false'}
          style={zoneStyle('search')}
          onPointerDown={startZoneDrag('search')}
        >
          <SearchBar
            engine={settings.searchEngine}
            onEngineChange={(engine) => patchSettings({ searchEngine: engine })}
            onEngage={() => setSearching(true)}
            onRelease={() => setSearching(false)}
          />
        </div>

        <div
          ref={clockRef}
          className="layout-zone zone-clock"
          data-editing={editing ? 'true' : 'false'}
          style={zoneStyle('clock')}
          onPointerDown={startZoneDrag('clock')}
        >
          <WeatherBand
            showDate={settings.showDate}
            showWeather={settings.showWeather}
            city={settings.weatherCity}
            wpClass={wallpaperInfo.cls}
            style={clockColorVars}
          />
        </div>

        <div
          ref={navRef}
          className="layout-zone zone-nav"
          data-editing={editing ? 'true' : 'false'}
          style={zoneStyle('nav')}
          onPointerDown={startZoneDrag('nav')}
        >
          <NavGrid
            apps={navApps}
            mode={scrollMode}
            disabled={editing || settingsOpen}
            onOpen={openApp}
            onOpenLibrary={() => openLibrary()}
            onAppMenu={openAppMenu}
          />
        </div>

        <div
          ref={dockRef}
          className="layout-zone zone-dock"
          data-editing={editing ? 'true' : 'false'}
          style={zoneStyle('dock')}
          onPointerDown={startZoneDrag('dock')}
        >
          <Dock apps={dockApps} disabled={editing || settingsOpen} onOpen={openApp} onAppMenu={openAppMenu} />
        </div>

        {components.pomodoro ? (
          <DraggableWidget id="widget-pomodoro" defaultPos={{ x: 24, y: 24 }}>
            <PomodoroTimer />
          </DraggableWidget>
        ) : null}
        {components.heatmap ? (
          <DraggableWidget id="widget-heatmap" defaultPos={{ x: 24, y: 320 }}>
            <GitHubUsageHeatmap />
          </DraggableWidget>
        ) : null}
        {components.todo ? (
          <DraggableWidget id="widget-todo" defaultPos={{ x: 24, y: 620 }}>
            <TodoWidget todos={todos} onChange={(next) => update({ todos: next })} />
          </DraggableWidget>
        ) : null}
      </div>

      {editing ? (
        <div className="layout-toolbar glass-panel">
          <div className="layout-toolbar-head">
            <span>拖动区域定位，滑杆缩放</span>
            <button
              type="button"
              className="glass-primary layout-done"
              onClick={() => {
                setEditing(false);
                flush();
              }}
            >
              完成
            </button>
          </div>
          <div className="layout-scale-grid">
            {ZONE_KEYS.map((zone) => {
              const item = settings.layout[zone] || DEFAULT_LAYOUT[zone];
              const percent = Math.round((item.scale || 1) * 100);
              return (
                <div key={zone} className="layout-scale-row">
                  <span className="layout-scale-name">{ZONE_LABELS[zone]}</span>
                  <input
                    type="range"
                    className="glass-range"
                    min={MIN_SCALE * 100}
                    max={MAX_SCALE * 100}
                    step="1"
                    value={percent}
                    aria-label={`${ZONE_LABELS[zone]}缩放`}
                    onChange={(event) => setZoneScale(zone, Number(event.target.value) / 100)}
                  />
                  <button
                    type="button"
                    className="layout-scale-value"
                    title="重置为 100%"
                    onClick={() => setZoneScale(zone, 1)}
                  >
                    {percent}%
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="home-corner">
          <BackgroundRefresh
            onRefresh={refreshBackground}
            refreshing={background.refreshing}
            hint={backgroundFixed ? '固定壁纸：先在设置里恢复随机' : undefined}
          />
          <button
            type="button"
            className="home-icon-btn home-settings-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label="设置"
            title="设置"
          >
            <Settings size={19} />
          </button>
        </div>
      )}

      {drag.session ? (
        <div
          className="drag-ghost"
          style={{ left: drag.session.pointer.x, top: drag.session.pointer.y }}
        >
          <IconGlyph app={drag.session.app} size={56} />
          <span className="drag-ghost-label">{drag.session.app.name}</span>
        </div>
      ) : null}

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        update={update}
        onEditLayout={() => {
          setSettingsOpen(false);
          setEditing(true);
        }}
        onResetLayout={resetLayout}
        onSaveBackground={saveBackground}
        onRestoreRandom={restoreRandom}
        onClearIcons={handleClearIcons}
        onLogout={handleLogout}
        backgroundFixed={backgroundFixed}
      />

      <AppLibraryDialog
        open={libraryOpen}
        onClose={closeLibrary}
        apps={apps}
        update={update}
        initialApp={libraryEdit}
        startIn={libraryStart}
      />

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          flipUpTo={menu.flipUpTo}
          title={menu.app ? menu.app.name : '桌面'}
          onClose={closeMenu}
        >
          {menu.app ? (
            <>
              <MenuHeader app={menu.app} />
              <MenuItem
                icon={ExternalLink}
                label="打开"
                onClick={() => {
                  openApp(menu.app);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={Pencil}
                label="编辑"
                hint="名称 / 网址 / 图标"
                onClick={() => {
                  openLibrary({ app: menu.app });
                  closeMenu();
                }}
              />
              {menu.app.zone === 'dock' ? (
                <MenuItem
                  icon={ArrowUpFromLine}
                  label="移回主导航"
                  onClick={() => {
                    moveAppToNav(menu.app);
                    closeMenu();
                  }}
                />
              ) : (
                <MenuItem
                  icon={ArrowDownToLine}
                  label="移到 Dock"
                  hint={dockApps.length >= DOCK_LIMIT ? '已满' : undefined}
                  disabled={dockApps.length >= DOCK_LIMIT}
                  onClick={() => {
                    moveAppToDock(menu.app);
                    closeMenu();
                  }}
                />
              )}
              <MenuSeparator />
              <MenuItem
                icon={Trash2}
                label="删除"
                hint="可撤销"
                danger
                onClick={() => {
                  removeApp(menu.app);
                  closeMenu();
                }}
              />
            </>
          ) : (
            <>
              <MenuHeader note="桌面" />
              <MenuItem
                icon={RefreshCw}
                label="换一张壁纸"
                hint={backgroundFixed ? '固定中' : undefined}
                onClick={() => {
                  refreshBackground();
                  closeMenu();
                }}
              />
              <MenuItem
                icon={Plus}
                label="添加应用"
                onClick={() => {
                  openLibrary({ mode: 'add' });
                  closeMenu();
                }}
              />
              <MenuItem
                icon={Move}
                label="整理布局"
                onClick={() => {
                  setEditing(true);
                  closeMenu();
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={Settings}
                label="设置"
                onClick={() => {
                  setSettingsOpen(true);
                  closeMenu();
                }}
              />
            </>
          )}
        </ContextMenu>
      ) : null}
    </div>
  );
};

export default Home;
