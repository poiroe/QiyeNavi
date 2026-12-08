import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

/** 图片还没到位（或加载失败）时的兜底底色，首页与登录页共用 */
export const BG_FALLBACK = 'linear-gradient(160deg, #dfe7f1 0%, #c9d6e8 45%, #e9e4dc 100%)';

/**
 * 亮度调节会改变实际观感：压暗到 88% 以下按深色壁纸处理，提亮到 125% 以上按浅色处理。
 * 二次元随机图亮度事前不可知，tone 记为 auto，交给 CSS 用字幕式配色兜住深浅两种情况。
 */
export const resolveTone = (tone, brightness = 100) => {
  if (tone === 'auto') return 'auto';
  const value = Number(brightness);
  if (Number.isFinite(value) && value <= 88) return 'dark';
  if (Number.isFinite(value) && value >= 125) return 'light';
  return tone === 'dark' ? 'dark' : 'light';
};

const pickTone = (item) =>
  item?.tone === 'dark' || item?.tone === 'light' ? item.tone : 'auto';

/** 同一次页面会话内复用同一张随机图，避免登录页 → 主页各请求一次 */
let memoryItem = null;

/**
 * 取一张随机图。force 用于「手动刷新」：绕过会话内记忆重新问接口，
 * 否则换壁纸按钮永远只会拿到第一次那张。
 */
const fetchBackground = async ({ force = false } = {}) => {
  if (memoryItem && !force) return memoryItem;
  const payload = await api.background();
  const items = (payload?.items || [])
    .filter((item) => item?.url)
    .map((item) => ({ url: item.url, tone: pickTone(item) }));
  if (!items.length) return null;
  memoryItem = items[Math.floor(Math.random() * items.length)];
  return memoryItem;
};

/**
 * 背景图：固定背景优先；否则每次打开从接口取一张随机图（二次元接口会 302 到具体图片）。
 * 返回值带 tone（dark / light / auto），用于在深色壁纸上把时钟文字切成浅色；
 * 另附 refresh（换一张）与 refreshing（正在取图），供右上角刷新按钮使用。
 */
export const useBackgroundUrl = (fixedUrl, fixedTone = 'light') => {
  const [item, setItem] = useState(() => (fixedUrl ? null : memoryItem));
  const [refreshing, setRefreshing] = useState(false);
  const currentUrl = useRef(fixedUrl || memoryItem?.url || '');
  currentUrl.current = fixedUrl || item?.url || '';

  useEffect(() => {
    if (fixedUrl || memoryItem) return undefined;
    let cancelled = false;
    fetchBackground()
      .then((next) => {
        if (!cancelled && next) setItem(next);
      })
      .catch(() => {
        /* 使用渐变兜底 */
      });
    return () => {
      cancelled = true;
    };
  }, [fixedUrl]);

  const refresh = useCallback(async () => {
    if (fixedUrl) return;
    setRefreshing(true);
    try {
      // 随机接口可能给出与当前相同的一张，最多重试 3 次避免「点了没反应」
      let next = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        next = await fetchBackground({ force: true });
        if (next && next.url !== currentUrl.current) break;
      }
      if (next) setItem(next);
    } catch {
      /* 保持当前背景 */
    } finally {
      setRefreshing(false);
    }
  }, [fixedUrl]);

  if (fixedUrl) {
    return {
      url: fixedUrl,
      tone: fixedTone === 'dark' || fixedTone === 'auto' ? fixedTone : 'light',
      refresh,
      refreshing: false,
    };
  }
  return {
    url: item?.url || '',
    tone: item?.tone || 'light',
    refresh,
    refreshing,
  };
};
