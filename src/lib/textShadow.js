/**
 * 时间区三处文字（时间 / 日期 / 天气）的阴影预设 + 强度缩放。
 *
 * 阴影要从 CSS 搬到 JS，是因为「阴影强度」滑杆需要按比例缩小每一层 rgba 的 alpha，
 * 而 text-shadow 的 alpha 无法用 CSS 变量乘出来。这里存的是和 CSS 一一对应的字符串，
 * 改预设时两边都要同步（home.css 里保留了同一份作为 var() fallback，供登录页使用）。
 */
const PRESETS = {
  // 浅色壁纸：深字 + 下方白色柔光
  light: {
    normal: {
      clock:
        '0 1px 3px rgba(255, 255, 255, 0.7), 0 8px 30px rgba(255, 255, 255, 0.5)',
      meta: '0 1px 2px rgba(255, 255, 255, 0.55)',
      weather: '0 1px 2px rgba(255, 255, 255, 0.55)',
    },
    emboss: {
      // 浮雕的「凸起」靠下沿白色高光 + 上沿一道窄暗边，两者都不能太小，
      // 否则白字上只剩一层普通投影（白色高光压在白色笔画上看不见）
      clock:
        '0 1px 0 rgba(255, 255, 255, 0.98), 0 -1px 1px rgba(8, 16, 28, 0.5), 0 3px 6px rgba(255, 255, 255, 0.72), 0 10px 26px rgba(255, 255, 255, 0.42)',
      meta:
        '0 1px 0 rgba(255, 255, 255, 0.92), 0 -1px 1px rgba(8, 16, 28, 0.4), 0 2px 4px rgba(255, 255, 255, 0.6)',
      weather:
        '0 1px 0 rgba(255, 255, 255, 0.92), 0 -1px 1px rgba(8, 16, 28, 0.4), 0 2px 4px rgba(255, 255, 255, 0.6)',
    },
  },
  // 深色壁纸：白字 + 暗色投影
  dark: {
    normal: {
      clock:
        '0 1px 2px rgba(6, 14, 26, 0.6), 0 2px 16px rgba(6, 14, 26, 0.55), 0 0 42px rgba(6, 14, 26, 0.35)',
      meta: '0 1px 3px rgba(6, 14, 26, 0.7), 0 0 12px rgba(6, 14, 26, 0.45)',
      weather: '0 1px 3px rgba(6, 14, 26, 0.88), 0 0 14px rgba(6, 14, 26, 0.58)',
    },
    emboss: {
      // 白字上白色高光不显眼，浮雕感只能靠「光从下方来」：投影挪到笔画上方，
      // 再压一道下沿短暗边，整块看起来才是从底面上凸出来的
      clock:
        '0 -1px 1px rgba(6, 14, 26, 0.8), 0 -3px 10px rgba(6, 14, 26, 0.5), 0 1px 1px rgba(6, 14, 26, 0.32), 0 2px 3px rgba(6, 14, 26, 0.28)',
      meta:
        '0 -1px 1px rgba(6, 14, 26, 0.7), 0 -2px 6px rgba(6, 14, 26, 0.42), 0 1px 2px rgba(6, 14, 26, 0.3)',
      weather:
        '0 -1px 1px rgba(6, 14, 26, 0.78), 0 -2px 6px rgba(6, 14, 26, 0.46), 0 1px 2px rgba(6, 14, 26, 0.3)',
    },
  },
  // 亮度不可知的随机壁纸：白字 + 四向窄描边（字幕质感）
  auto: {
    normal: {
      clock:
        '-1px 0 1px rgba(8, 16, 28, 0.75), 1px 0 1px rgba(8, 16, 28, 0.75), 0 -1px 1px rgba(8, 16, 28, 0.75), 0 1px 1px rgba(8, 16, 28, 0.75), 0 3px 18px rgba(8, 16, 28, 0.5), 0 0 44px rgba(8, 16, 28, 0.32)',
      meta: '0 1px 2px rgba(8, 16, 28, 0.85), 0 0 10px rgba(8, 16, 28, 0.6)',
      weather: '0 1px 3px rgba(6, 14, 26, 0.88), 0 0 14px rgba(6, 14, 26, 0.58)',
    },
    emboss: {
      clock:
        '0 -1px 1px rgba(6, 14, 26, 0.85), 0 -3px 10px rgba(6, 14, 26, 0.5), 0 1px 1px rgba(6, 14, 26, 0.34), 0 2px 3px rgba(6, 14, 26, 0.3)',
      meta:
        '0 -1px 1px rgba(6, 14, 26, 0.72), 0 -2px 6px rgba(6, 14, 26, 0.44), 0 1px 2px rgba(6, 14, 26, 0.32)',
      weather:
        '0 -1px 1px rgba(6, 14, 26, 0.8), 0 -2px 6px rgba(6, 14, 26, 0.48), 0 1px 2px rgba(6, 14, 26, 0.32)',
    },
  },
};

const shrinkAlpha = (shadow, factor) =>
  shadow.replace(/rgba\(([^()]+)\)/g, (match, body) => {
    const parts = body.split(',').map((piece) => piece.trim());
    if (parts.length !== 4) return match;
    const alpha = Number(parts[3]);
    if (!Number.isFinite(alpha)) return match;
    const next = (alpha * factor).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${next || 0})`;
  });

/**
 * @param {'light'|'dark'|'auto'} tone 壁纸明暗
 * @param {boolean} emboss 是否开启文字浮雕
 * @param {number} strength 阴影强度百分比（0–100，默认 100）
 */
export const buildTextShadow = (tone, emboss, strength = 100) => {
  const preset = PRESETS[tone] || PRESETS.light;
  const group = emboss ? preset.emboss : preset.normal;
  const value = Number(strength);
  const percent = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 100;
  // 强度归零就整体去掉阴影；这里必须返回同形状的对象，Home 会按 key 取用
  if (!emboss && percent <= 0) return { clock: 'none', meta: 'none', weather: 'none' };
  // 浮雕是一整套独立的字形样式（下沿高光 + 上沿暗边），不跟阴影强度缩放：
  // 跟着缩放的话，强度调低后开关就「看起来没反应」，而浮雕恰恰靠这几层小偏移成立
  const factor = emboss ? 1 : percent / 100;
  return {
    clock: shrinkAlpha(group.clock, factor),
    meta: shrinkAlpha(group.meta, factor),
    weather: shrinkAlpha(group.weather, factor),
  };
};
