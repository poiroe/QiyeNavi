/**
 * 壁纸亮度采样：把背景图切成 16×9 的亮度网格（由 public/wallpapers/index.json 提供，
 * 数值是 WCAG 相对亮度 0–100 的整数），算出时间区背后那一块的平均亮度与标准差，
 * 用来决定时间区用黑字还是白字。不判断「要不要加底衬」——时间区不再铺垫色块，
 * 对比度由 textShadow.js 的阴影预设保证。
 *
 * 只服务于时间区（时间 + 日期 + 天气），页面其它区域不参与。
 */

const COLS = 16;
const ROWS = 9;

/** 网格表只请求一次 */
let table = null;
let tablePromise = null;

export async function loadTable() {
  if (table) return table;
  if (!tablePromise) {
    tablePromise = fetch('/wallpapers/index.json')
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({}))
      .then((json) => {
        table = json && typeof json === 'object' ? json : {};
        return table;
      });
  }
  return tablePromise;
}

/** 从壁纸地址里取文件名：兼容相对路径、http(s) 直链、带 query 的情况 */
export const wallpaperKey = (bgUrl) => {
  if (!bgUrl) return '';
  const clean = bgUrl.split('?')[0].split('#')[0];
  const name = clean.split('/').pop() || '';
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

/**
 * 计算元素背后的壁纸亮度。
 * @param {Element} el 时间区容器
 * @param {string} bgUrl 当前壁纸地址（/wallpapers/12.webp 或外链）
 * @param {number} brightness 背景亮度滑块，0–1，1 表示原图
 * @returns {{L:number, SD:number}|null} 查不到对应壁纸时返回 null
 */
export function sampleBehind(el, bgUrl, brightness = 1) {
  const info = table?.[wallpaperKey(bgUrl)];
  if (!el || !info || !Array.isArray(info.grid)) return null;

  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // background-size: cover + background-position: center
  const scale = Math.max(vw / info.w, vh / info.h);
  const ox = (vw - info.w * scale) / 2;
  const oy = (vh - info.h * scale) / 2;

  const r = el.getBoundingClientRect();
  const toCol = (x) => Math.min(COLS - 1, Math.max(0, Math.floor(((x - ox) / scale / info.w) * COLS)));
  const toRow = (y) => Math.min(ROWS - 1, Math.max(0, Math.floor(((y - oy) / scale / info.h) * ROWS)));

  let sumL = 0;
  let sumSD = 0;
  let n = 0;
  for (let row = toRow(r.top); row <= toRow(r.bottom); row += 1) {
    for (let col = toCol(r.left); col <= toCol(r.right); col += 1) {
      const index = row * COLS + col;
      sumL += (info.grid[index] || 0) / 100;
      sumSD += (info.sd?.[index] || 0) / 100;
      n += 1;
    }
  }
  if (!n) return null;

  const L = (sumL / n) * Math.pow(brightness, 2.2);
  return { L, SD: sumSD / n };
}

/** WCAG 对比度 */
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** 深色字（#1c1c1e）与白字各自的相对亮度 */
const L_DARK_TEXT = 0.012;
const L_LIGHT_TEXT = 1;

/** 两种取向各自配套的文字颜色，时间区三项（时间 / 日期 / 天气）共用 */
export const TEXT_COLORS = {
  'on-light': {
    clock: '#1c1c1e',
    meta: 'rgba(28, 28, 30, 0.74)',
    weather: '#1c1c1e',
  },
  'on-dark': {
    clock: 'rgba(255, 255, 255, 0.98)',
    meta: 'rgba(255, 255, 255, 0.86)',
    weather: 'rgba(255, 255, 255, 0.96)',
  },
};

/**
 * 选黑字还是白字（取对比度更高的一档）。
 *
 * 时间区不再垫任何色块，对比度全靠 textShadow.js 的阴影预设兜住：
 * 白字配 42px 暗色外发光，黑字配白色柔光，两者都不产生可见的矩形底。
 * @param {{L:number, SD:number}|null} sample
 */
export function pickStyle(sample) {
  if (!sample) return { cls: 'on-dark' };
  const cDark = contrast(sample.L, L_DARK_TEXT);
  const cLight = contrast(sample.L, L_LIGHT_TEXT);
  return { cls: cDark >= cLight ? 'on-light' : 'on-dark' };
}
