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

/** 单张图最多等这么久；超时就照常切换（背景层会接着加载），避免弱网下换壁纸一直没反应 */
const PRELOAD_TIMEOUT = 8000;

/**
 * 等图片真正可绘制（下载 + 解码）再放行。
 * 字色是跟着 url 一起切的：url 一变，时间区立刻按新壁纸重算黑字/白字，
 * 而图片要下载完才会淡入。所以在这里把 url 的切换时机推迟到图片就绪，
 * 字色与画面才会同时开始过渡。
 * 返回 'ok'（可绘制）/ 'timeout'（等太久了，交给背景层接着加载）/ 'error'（地址坏了）。
 */
const waitForImage = (url) =>
  new Promise((resolve) => {
    if (!url) {
      resolve('error');
      return;
    }
    const img = new Image();
    let settled = false;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(status);
    };
    const timer = setTimeout(() => finish('timeout'), PRELOAD_TIMEOUT);
    img.decoding = 'async';
    img.onload = () => {
      // onload 只保证字节到位，decode() 保证解码完成，淡入第一帧不会卡顿
      const decoded = img.decode ? img.decode() : null;
      if (decoded && typeof decoded.then === 'function') decoded.then(() => finish('ok'), () => finish('ok'));
      else finish('ok');
    };
    img.onerror = () => finish('error');
    img.src = url;
    if (img.complete && img.naturalWidth) finish('ok');
  });

/**
 * 背景图：固定背景优先；否则每次打开从接口取一张随机图（二次元接口会 302 到具体图片）。
 * 返回值带 tone（dark / light / auto），用于在深色壁纸上把时钟文字切成浅色；
 * 另附 refresh（换一张）与 refreshing（正在取图 + 等图片就绪），供右上角刷新按钮使用。
 */
export const useBackgroundUrl = (fixedUrl, fixedTone = 'light') => {
  const [item, setItem] = useState(() => (fixedUrl ? null : memoryItem));
  const [refreshing, setRefreshing] = useState(false);
  const currentUrl = useRef(fixedUrl || memoryItem?.url || '');
  currentUrl.current = fixedUrl || item?.url || '';
  const busy = useRef(false);

  useEffect(() => {
    if (fixedUrl || memoryItem) return undefined;
    let cancelled = false;
    fetchBackground()
      .then(async (next) => {
        if (!next || cancelled) return;
        await waitForImage(next.url);
        if (!cancelled) setItem(next);
      })
      .catch(() => {
        /* 使用渐变兜底 */
      });
    return () => {
      cancelled = true;
    };
  }, [fixedUrl]);

  const refresh = useCallback(async () => {
    // 右键菜单里的「换一张壁纸」没有冷却环，这里挡住并发：上一次还没换完就忽略
    if (fixedUrl || busy.current) return;
    busy.current = true;
    setRefreshing(true);
    const previous = memoryItem;
    const hasCurrent = Boolean(currentUrl.current);
    try {
      // 随机接口可能给出与当前相同的一张，最多重试 3 次避免「点了没反应」
      let next = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        next = await fetchBackground({ force: true });
        if (next && next.url !== currentUrl.current) break;
      }
      if (!next) return;

      // 图没就绪之前 url 不变：旧壁纸继续显示，时间区字色也保持不变
      const status = await waitForImage(next.url);
      if (status === 'error' && hasCurrent) {
        memoryItem = previous; // 新图地址是坏的：保留当前壁纸，别让登录页/下次打开记住它
        return;
      }
      // 'ok' 正常切换；'timeout' 也照常切换，背景层会接着把它加载完再淡入
      setItem(next);
    } catch {
      /* 保持当前背景 */
    } finally {
      busy.current = false;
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
