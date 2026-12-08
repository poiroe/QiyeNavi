import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/**
 * 图标获取与缓存
 * 顺序：favicon.im → Google s2(sz=256) → icon.horse → icon.bqb.cool
 * 判定：加载失败、尺寸 < 96px（含 Google 默认占位地球）则换下一个来源；全部失败用首字。
 * 缓存：localStorage（先读）+ KV（批量读写），图标 30 天，首字 7 天。
 */

const STORAGE_PREFIX = 'nav:icon:v1:';
const URL_TTL = 30 * 86400000;
const TEXT_TTL = 7 * 86400000;
const MIN_SIZE = 96;

const SOURCES = [
  (domain) => `https://favicon.im/${domain}?larger=true`,
  (domain) => `https://www.google.com/s2/favicons?domain=${domain}&sz=256`,
  (domain) => `https://icon.horse/icon/${domain}`,
  (domain) => `https://icon.bqb.cool/?url=${encodeURIComponent(domain)}`,
];

const memory = new Map();
const listeners = new Set();
const pending = new Set();
const inflight = new Set();
const pushQueue = new Map();

let flushTimer = null;
let pushTimer = null;
let pushRetryTimer = null;

export const domainOfUrl = (url) => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
};

const isExplicitIcon = (icon) =>
  typeof icon === 'string' && (/^https?:\/\//i.test(icon) || icon.startsWith('data:') || icon.startsWith('/'));

// icon 字段的特殊取值：'letter' 表示固定用名称首字（不再自动解析）
const LETTER_ICON = 'letter';

const readLocal = (domain) => {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + domain);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.type) return null;
    if (Number(parsed.exp) <= Date.now()) {
      localStorage.removeItem(STORAGE_PREFIX + domain);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const writeLocal = (domain, entry) => {
  try {
    localStorage.setItem(STORAGE_PREFIX + domain, JSON.stringify(entry));
  } catch {
    /* 忽略配额问题 */
  }
  memory.set(domain, entry);
};

export const getCachedIcon = (domain) => {
  if (!domain) return null;
  if (memory.has(domain)) return memory.get(domain);
  const local = readLocal(domain);
  if (local) memory.set(domain, local);
  return local;
};

const notify = () => {
  for (const listener of listeners) listener();
};

export const subscribeIcons = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const loadImage = (url) =>
  new Promise((resolve) => {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 2500);
    image.onload = () => finish(image.naturalWidth >= MIN_SIZE && image.naturalHeight >= MIN_SIZE);
    image.onerror = () => finish(false);
    image.src = url;
  });

const sendPush = async (items, retried) => {
  try {
    await api.saveIcons(items);
  } catch (error) {
    // 服务端对图标写入有最小间隔：这一批别丢，合并回队列稍后补发一次
    if (error?.status === 429 && !retried) {
      for (const [key, value] of Object.entries(items)) {
        if (!pushQueue.has(key)) pushQueue.set(key, value);
      }
      if (!pushTimer && !pushRetryTimer) {
        pushRetryTimer = setTimeout(() => {
          pushRetryTimer = null;
          const retryItems = {};
          for (const [key, value] of pushQueue.entries()) retryItems[key] = value;
          pushQueue.clear();
          if (Object.keys(retryItems).length) sendPush(retryItems, true);
        }, 3200);
      }
    }
    /* 其它失败不影响当前页面，本地缓存已经写好了 */
  }
};

const queuePush = (domain, entry) => {
  pushQueue.set(domain, { t: entry.type, v: entry.type === 'text' ? 'letter' : entry.value });
  if (pushTimer) return;
  pushTimer = setTimeout(async () => {
    pushTimer = null;
    if (!pushQueue.size) return;
    const items = {};
    for (const [key, value] of pushQueue.entries()) items[key] = value;
    pushQueue.clear();
    await sendPush(items, false);
  }, 1200);
};

const resolveDomain = async (domain, name) => {
  if (inflight.has(domain)) return;
  inflight.add(domain);

  try {
    for (const source of SOURCES) {
      const url = source(domain);
      const ok = await loadImage(url);
      if (ok) {
        const entry = { type: 'url', value: url, exp: Date.now() + URL_TTL };
        writeLocal(domain, entry);
        queuePush(domain, entry);
        return;
      }
    }

    const text = { type: 'text', value: (name || domain).slice(0, 1), exp: Date.now() + TEXT_TTL };
    writeLocal(domain, text);
    queuePush(domain, text);
  } finally {
    inflight.delete(domain);
  }
};

const flush = async () => {
  flushTimer = null;
  const domains = Array.from(pending);
  pending.clear();
  if (!domains.length) return;

  // 1) 先读 KV：命中就不再逐张图片探测
  let remote = {};
  try {
    const payload = await api.getIcons(domains.slice(0, 60));
    remote = payload?.items || {};
  } catch {
    remote = {};
  }

  for (const [domain, item] of Object.entries(remote)) {
    if (!item || !item.v) continue;
    writeLocal(domain, { type: item.t === 'text' ? 'text' : 'url', value: item.v, exp: Number(item.e) });
  }

  // 2) 未命中的域名在浏览器端依次尝试各来源（尺寸判断也在浏览器端完成）
  const rest = domains.filter((domain) => !getCachedIcon(domain));
  await Promise.all(rest.map((domain) => resolveDomain(domain)));

  notify();
};

const requestDomains = (domains) => {
  for (const domain of domains) {
    if (domain && !getCachedIcon(domain) && !inflight.has(domain)) pending.add(domain);
  }
  if (!pending.size) return;
  if (flushTimer) return;
  flushTimer = setTimeout(flush, 120);
};

/** 预取一组应用的图标（同一批域名合并成一次接口请求） */
export const prefetchIcons = (apps) => {
  const domains = apps
    .filter((app) => !isExplicitIcon(app.icon) && app.icon !== LETTER_ICON)
    .map((app) => domainOfUrl(app.url))
    .filter(Boolean);
  requestDomains(Array.from(new Set(domains)));
};

/** 丢掉某个域名的缓存（本地 + 内存），用于「按网址重新解析」 */
export const forgetIcon = (domain) => {
  if (!domain) return;
  memory.delete(domain);
  try {
    localStorage.removeItem(STORAGE_PREFIX + domain);
  } catch {
    /* ignore */
  }
};

/** 强制按网址重新解析一次图标（应用库「自动获取」用） */
export const refreshIcon = async (domain, name) => {
  if (!domain) return;
  forgetIcon(domain);
  await resolveDomain(domain, name);
  notify();
};

/**
 * 把一个已知的好图标（如站点 meta 里的 apple-touch-icon，通常 180px）直接写进缓存。
 * 只是「提前占位」，仍然要通过尺寸校验，避免把坏链当图标。
 */
export const primeIcon = async (domain, url) => {
  if (!domain || !isExplicitIcon(url)) return false;
  const ok = await loadImage(url);
  if (!ok) return false;
  const entry = { type: 'url', value: url, exp: Date.now() + URL_TTL };
  writeLocal(domain, entry);
  queuePush(domain, entry);
  notify();
  return true;
};

export const clearIconCache = async () => {
  memory.clear();
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* ignore */
  }
  notify();
  try {
    await api.clearIcons();
  } catch {
    /* 离线时只清本地 */
  }
};

/** 单个应用的图标状态：显式地址直接用，'letter' 固定首字，否则走自动解析 */
export const useIcon = (app) => {
  const letterOnly = app?.icon === LETTER_ICON;
  const explicit = !letterOnly && isExplicitIcon(app?.icon) ? app.icon : '';
  const domain = explicit || letterOnly ? '' : domainOfUrl(app?.url || '');
  const [entry, setEntry] = useState(() => getCachedIcon(domain));

  useEffect(() => {
    if (!domain) return undefined;
    setEntry(getCachedIcon(domain));
    const unsubscribe = subscribeIcons(() => setEntry(getCachedIcon(domain)));
    requestDomains([domain]);
    return unsubscribe;
  }, [domain]);

  if (letterOnly) {
    return { type: 'text', value: (app?.name || '').trim().slice(0, 1), domain: '', explicit: true };
  }
  if (explicit) return { type: 'url', value: explicit, domain: '', explicit: true };
  return entry ? { ...entry, domain, explicit: false } : { type: 'pending', value: '', domain, explicit: false };
};
