/**
 * Google s2 图标代理（让国内也能拿到 Google 的图标）
 *
 * 为什么需要：国内浏览器直连 www.google.com 基本不通，把 Google 直接放回图标链
 * 只会让每个域名多白等 2.5 秒。Worker 跑在 Cloudflare 的境外网络上，由它代取 Google，
 * 再以本站同源图片返回给浏览器；浏览器端只连自己的域名。
 *
 * 硬约束（和站点元信息代取同一套标准）：
 * - 入参只接受合法域名，不接受 URL：拼到固定 Google 地址上，杜绝任意代理 / SSRF。
 * - s2 会 302 到 t1.gstatic.com，逐跳校验目标必须在 Google 自家域名白名单内，最多 3 跳。
 * - 5 秒总超时覆盖整条重定向链，只收 image/*，最多 256KB，失败一律 404 且不缓存。
 * - 成功结果用 Cache API 缓存半年（不占 KV 写额度），与前端 localStorage / KV 的 180 天一致。
 * - 入口的同源校验与限流在 index.js 里做。
 */

const GOOGLE_S2 = 'https://www.google.com/s2/favicons';
const GOOGLE_HOST = /^(?:[a-z0-9-]+\.)?(?:google\.com|gstatic\.com|googleusercontent\.com)$/i;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_ICON_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 3;
const CACHE_MAX_AGE = 15552000; // 180 天

// 纯主机名（含 punycode），拒绝路径 / 端口 / 凭据 / 查询串；额外拒绝点分 IPv4
const DOMAIN_RE =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;

export const isFaviconDomain = (value) =>
  typeof value === 'string' && DOMAIN_RE.test(value) && !IPV4_RE.test(value);

/** s2 → gstatic 的每一跳都必须在 Google 自家域名上，且是干净的 https URL */
const isGoogleTarget = (raw) => {
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      GOOGLE_HOST.test(url.hostname)
    );
  } catch {
    return false;
  }
};

const cacheKey = (origin, domain) => `${origin}/__favicon-cache/${encodeURIComponent(domain)}`;

const readCache = async (key) => {
  try {
    return (await caches.default.match(new Request(key))) || null;
  } catch {
    // 本地 wrangler dev / Cache API 不可用时直接回源，不影响功能
    return null;
  }
};

const writeCache = async (key, response) => {
  try {
    await caches.default.put(new Request(key), response.clone());
  } catch {
    /* 缓存写失败不影响本次返回 */
  }
};

/** 流式读图片，超 256KB 立刻断流 */
const readIconBytes = async (response) => {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      size += value.byteLength;
      if (size > MAX_ICON_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return size ? out : null;
};

const fetchGoogleIcon = async (domain) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = `${GOOGLE_S2}?domain=${encodeURIComponent(domain)}&sz=256`;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!isGoogleTarget(current)) return null;

      const response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': BROWSER_UA,
          accept: 'image/png,image/webp,image/*;q=0.8,*/*;q=0.5',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return null;
        try {
          current = new URL(location, current).toString();
        } catch {
          return null;
        }
        continue;
      }

      if (response.status !== 200) return null;
      const contentType = (response.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!contentType.startsWith('image/')) return null;

      const bytes = await readIconBytes(response);
      return bytes ? { bytes, contentType } : null;
    }
    return null;
  } catch {
    // 超时 / 网络错误：交给前端换下一个来源（这里已经是最后一个，会回退首字）
    return null;
  } finally {
    clearTimeout(timer);
  }
};

// 同一实例里并发请求同一个域名时共用一次回源
const inflight = new Map();

const notFound = () =>
  new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });

export async function handleFavicon(request) {
  const url = new URL(request.url);
  const domain = (url.searchParams.get('domain') || '').trim().toLowerCase().slice(0, 253);
  if (!isFaviconDomain(domain)) return notFound();

  const key = cacheKey(url.origin, domain);
  const cached = await readCache(key);
  if (cached) return cached;

  let task = inflight.get(domain);
  if (!task) {
    task = fetchGoogleIcon(domain).finally(() => inflight.delete(domain));
    inflight.set(domain, task);
  }
  const icon = await task;
  if (!icon) return notFound();

  const response = new Response(icon.bytes, {
    headers: {
      'content-type': icon.contentType,
      'cache-control': `public, max-age=${CACHE_MAX_AGE}, immutable`,
      'x-content-type-options': 'nosniff',
      'x-favicon-source': 'google-s2',
    },
  });
  await writeCache(key, response);
  return response;
}
