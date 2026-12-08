export const DOCK_LIMIT = 10;

const localSvg = (name) => `/svgs/${name}.svg`;

/**
 * 默认图标：一个新账号开箱就有的 13 个入口。
 * 有本地 SVG 的复用，其余留空交给 favicon 链自动解析（添加应用时还会走 /api/site-meta 取官方图标）。
 * zone: nav = 主导航图标区，dock = 底部 Dock
 */
export const DEFAULT_APPS = [
  // Dock（5）：视频 / 音乐 / 短视频 / 社区 / AI
  { id: 'a-bilibili', name: 'bilibili', url: 'https://www.bilibili.com', icon: localSvg('bilibili'), zone: 'dock' },
  { id: 'a-netease', name: '网易云音乐', url: 'https://music.163.com', icon: '', zone: 'dock' },
  { id: 'a-douyin', name: '抖音', url: 'https://www.douyin.com', icon: '', zone: 'dock' },
  { id: 'a-xhs', name: '小红书', url: 'https://www.xiaohongshu.com', icon: '', zone: 'dock' },
  { id: 'a-deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/', icon: localSvg('deepseek'), zone: 'dock' },
  // 主导航（8）：社区 / AI / 邮箱 / 购物
  { id: 'a-xiaoheihe', name: '小黑盒', url: 'https://www.xiaoheihe.cn/app/bbs/home', icon: '', zone: 'nav' },
  { id: 'a-claude', name: 'Claude', url: 'https://claude.ai', icon: '', zone: 'nav' },
  { id: 'a-gemini', name: 'Gemini', url: 'https://gemini.google.com', icon: '', zone: 'nav' },
  { id: 'a-chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', icon: '', zone: 'nav' },
  { id: 'a-gmail', name: 'Gmail', url: 'https://mail.google.com', icon: localSvg('gmail'), zone: 'nav' },
  { id: 'a-workbuddy', name: 'WorkBuddy', url: 'https://www.workbuddy.cn', icon: '', zone: 'nav' },
  { id: 'a-jd', name: '京东', url: 'https://www.jd.com', icon: '', zone: 'nav' },
  { id: 'a-taobao', name: '淘宝', url: 'https://www.taobao.com', icon: '', zone: 'nav' },
];

/** 布局可调的四个区域：坐标是视口百分比，scale 是整体缩放 */
export const ZONE_KEYS = ['search', 'clock', 'nav', 'dock'];

export const ZONE_LABELS = {
  search: '搜索框',
  clock: '时间',
  nav: '主导航',
  dock: 'Dock',
};

export const MIN_SCALE = 0.6;
export const MAX_SCALE = 1.7;

export const DEFAULT_LAYOUT = {
  search: { x: 50, y: 31, scale: 1 },
  clock: { x: 50, y: 14, scale: 1 },
  nav: { x: 50, y: 44, scale: 1 },
  dock: { x: 50, y: 87, scale: 1 },
};

export const DEFAULT_SETTINGS = {
  scrollMode: 'auto',
  showDate: true,
  showWeather: true,
  weatherCity: '',
  components: { pomodoro: false, heatmap: false, todo: false },
  searchEngine: 'bing',
  background: { mode: 'random', url: '', tone: 'light' },
  backgroundBrightness: 100,
  backgroundBlur: 0,
  layout: DEFAULT_LAYOUT,
  // 时间区文字样式：颜色为空表示跟随壁纸明暗；透明度/阴影为百分比
  // 默认 80 / 30：略微透出壁纸、阴影只做一层薄托底，避免新账号一进来字压得太重
  textStyle: {
    clock: { color: '', opacity: 80, shadow: 30 },
    meta: { color: '', opacity: 80, shadow: 30 },
    weather: { color: '', opacity: 80, shadow: 30 },
  },
  textEmboss: false,
};

export const TEXT_STYLE_KEYS = ['clock', 'meta', 'weather'];

const clampNumber = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const normalizeZone = (zone) => (zone === 'dock' ? 'dock' : 'nav');

// 只接受 #rgb / #rrggbb，其余（含空字符串）都按“跟随壁纸”处理
const normalizeColor = (value) =>
  typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim())
    ? value.trim().toLowerCase()
    : '';

// 每一项独立存颜色 / 透明度 / 阴影强度；老账号只有 textColors 时按颜色迁移过来
const normalizeTextStyle = (source, legacyColors) => {
  const style = source && typeof source === 'object' ? source : null;
  const legacy = legacyColors && typeof legacyColors === 'object' ? legacyColors : {};
  const pick = (key) => {
    const item = style?.[key] && typeof style[key] === 'object' ? style[key] : {};
    return {
      color: normalizeColor(item.color !== undefined ? item.color : legacy[key]),
      opacity: clampNumber(item.opacity, 0, 100, 80),
      shadow: clampNumber(item.shadow, 0, 100, 30),
    };
  };
  return { clock: pick('clock'), meta: pick('meta'), weather: pick('weather') };
};

const normalizePoint = (point, fallback) => ({
  x: clampNumber(point?.x, 0, 100, fallback.x),
  y: clampNumber(point?.y, 0, 100, fallback.y),
  // 老数据没有 scale 时按 1 处理，缩放范围限制在 MIN_SCALE–MAX_SCALE
  scale: clampNumber(point?.scale, MIN_SCALE, MAX_SCALE, fallback.scale),
});

const normalizeApp = (app, index) => {
  if (!app || typeof app !== 'object' || !app.url) return null;
  const name = String(app.name || '').trim() || '应用';
  return {
    id: String(app.id || `app-${index}`),
    name: name.slice(0, 40),
    url: String(app.url),
    icon: typeof app.icon === 'string' ? app.icon : '',
    zone: normalizeZone(app.zone),
  };
};

export const createDefaultState = () => ({
  version: 2,
  apps: DEFAULT_APPS.map((app) => ({ ...app })),
  todos: [{ id: 1, text: 'Hello World', completed: false }],
  settings: {
    ...DEFAULT_SETTINGS,
    components: { ...DEFAULT_SETTINGS.components },
    background: { ...DEFAULT_SETTINGS.background },
    textStyle: {
      clock: { ...DEFAULT_SETTINGS.textStyle.clock },
      meta: { ...DEFAULT_SETTINGS.textStyle.meta },
      weather: { ...DEFAULT_SETTINGS.textStyle.weather },
    },
    layout: {
      search: { ...DEFAULT_LAYOUT.search },
      clock: { ...DEFAULT_LAYOUT.clock },
      nav: { ...DEFAULT_LAYOUT.nav },
      dock: { ...DEFAULT_LAYOUT.dock },
    },
  },
});

/** 把服务端/本地缓存的任意数据整理成稳定结构，缺失字段回落到默认值 */
export const normalizeState = (input) => {
  const base = createDefaultState();
  if (!input || typeof input !== 'object') return base;

  const navAppsProvided = Array.isArray(input.apps);
  const apps = (Array.isArray(input.apps) ? input.apps : [])
    .map(normalizeApp)
    .filter(Boolean);

  const seen = new Set();
  const unique = [];
  for (const app of apps) {
    if (seen.has(app.id)) app.id = `${app.id}-${unique.length}`;
    seen.add(app.id);
    unique.push(app);
  }

  // 用户主动清空时保持为空；只有字段缺失才回落到默认图标
  const normalizedApps = navAppsProvided ? unique : base.apps.map((app) => ({ ...app }));

  // Dock 最多 10 个，多出的顺延回主导航区
  let dockCount = 0;
  for (const app of normalizedApps) {
    if (app.zone === 'dock') {
      dockCount += 1;
      if (dockCount > DOCK_LIMIT) app.zone = 'nav';
    }
  }

  const settings = input.settings && typeof input.settings === 'object' ? input.settings : {};
  const layout = settings.layout || {};

  return {
    version: 2,
    apps: normalizedApps,
    todos: Array.isArray(input.todos) ? input.todos.slice(0, 200) : base.todos,
    settings: {
      ...base.settings,
      ...settings,
      scrollMode: ['auto', 'scroll', 'page'].includes(settings.scrollMode)
        ? settings.scrollMode
        : base.settings.scrollMode,
      showDate: settings.showDate !== false,
      showWeather: settings.showWeather !== false,
      weatherCity: String(settings.weatherCity || '').slice(0, 40),
      components: { ...base.settings.components, ...(settings.components || {}) },
      searchEngine: String(settings.searchEngine || base.settings.searchEngine),
      background: {
        mode: settings.background?.mode === 'fixed' ? 'fixed' : 'random',
        url: typeof settings.background?.url === 'string' ? settings.background.url : '',
        tone: ['dark', 'light', 'auto'].includes(settings.background?.tone)
          ? settings.background.tone
          : 'light',
      },
      backgroundBrightness: clampNumber(settings.backgroundBrightness, 0, 200, 100),
      backgroundBlur: clampNumber(settings.backgroundBlur, 0, 20, 0),
      layout: {
        search: normalizePoint(layout.search, DEFAULT_LAYOUT.search),
        clock: normalizePoint(layout.clock, DEFAULT_LAYOUT.clock),
        nav: normalizePoint(layout.nav, DEFAULT_LAYOUT.nav),
        dock: normalizePoint(layout.dock, DEFAULT_LAYOUT.dock),
      },
      textStyle: normalizeTextStyle(settings.textStyle, settings.textColors),
      textEmboss: settings.textEmboss === true,
    },
  };
};

export const zoneApps = (apps, zone) => apps.filter((app) => app.zone === zone);

export const mergeZones = (navApps, dockApps) => [
  ...navApps.map((app) => ({ ...app, zone: 'nav' })),
  ...dockApps.slice(0, DOCK_LIMIT).map((app) => ({ ...app, zone: 'dock' })),
];

export const createAppId = () =>
  `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
