import { json } from './util.js';

/* global HTMLRewriter */

/**
 * 站点元信息（名称 + 高清图标）
 *
 * 为什么要由 Worker 做：浏览器跨域读不到对方 HTML，只能后端代取。
 * 几条硬约束：
 * - 5 秒总超时（含全部重定向），最多跟 5 跳；只吃 text/html。
 * - 最多读 256KB，读到 </head> 立刻停并 cancel reader（og:site_name 等都在 head 里，比这更早）。
 * - 任何失败都不抛 500，统一 200 + 域名回退 + reason，前端只需一条成功分支。
 * - 成功缓存半年、失败 1 天，都按域名（同一域名的不同路径共用）。
 */

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 5;
const OK_TTL = 180 * 86400;
const FAIL_TTL = 86400;
const RATE_LIMIT = 30; // 每分钟每用户，只统计真正回源的请求
const RATE_TTL = 120;
const NAME_MAX = 16;

const cacheKey = (domain) => `site-meta:v1:${domain}`;

/* --------------------------- 纯函数（可单测） --------------------------- */

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  middot: '·',
  bull: '•',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  laquo: '«',
  raquo: '»',
  deg: '°',
  plusmn: '±',
  euro: '€',
  pound: '£',
  yen: '¥',
  sect: '§',
  para: '¶',
};

/** 解 HTML 实体：命名实体 + 十进制/十六进制。已被解码过的文本再跑一次也不会坏。 */
export const decodeEntities = (input) =>
  String(input ?? '').replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isInteger(code) || code < 1 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    const hit = ENTITIES[body.toLowerCase()];
    return hit === undefined ? whole : hit;
  });

/** 去实体 + 去控制字符/零宽 + 合并连续空白 + 去首尾空白 */
export const cleanText = (input) =>
  decodeEntities(input)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const len = (text) => Array.from(text).length;

/** 超过 16 个字符截断（按码点切，不切坏 emoji） */
export const truncateName = (text) => {
  if (!text) return '';
  const chars = Array.from(text);
  return chars.length > NAME_MAX ? chars.slice(0, NAME_MAX).join('').trim() : text;
};

/**
 * 标题拆分：分隔符前后带空格的一律拆；中文与中文之间的裸连字符也拆
 * （优酷那种「优酷-热门独播剧集…」没有空格）；下划线、冒号同理。
 * 连字符只在「汉字-汉字」时才单独拆，避免拆坏 ゜-゜ 这种日文颜文字。
 */
const STRONG_SPLIT = /\s+[|｜]\s*|\s*[|｜]\s+|\s+[-–—]{1,}\s+|[：:]|_+/g;
const CJK_DASH = /(?<=[\u4e00-\u9fff])\s*[-–—]\s*(?=[\u4e00-\u9fff])/g;

const splitTitle = (title) =>
  title
    .split(STRONG_SPLIT)
    .flatMap((part) => part.split(CJK_DASH))
    .map(cleanText)
    .filter(Boolean);

// 这些基本只是页面名，不是站点名
const GENERIC_PARTS = new Set([
  '首页',
  '主页',
  '官网',
  '网站',
  '网页',
  '欢迎光临',
  '登录',
  '注册',
  'home',
  'index',
  'untitled',
  'welcome',
]);

const scorePart = (part, index) => {
  const chars = len(part);
  let score = 0;
  if (/^[\x20-\x7e]+$/.test(part)) score += 2; // 纯 ASCII 通常就是英文品牌名（LINUX DO / GitHub）
  if (chars <= 12) score += 1;
  if (chars > NAME_MAX) score -= 2;
  if (index === 0) score += 1;
  if (GENERIC_PARTS.has(part.toLowerCase())) score -= 5;
  if (/[，。！？、；]/.test(part)) score -= 1; // 带句读的更像标语
  return score;
};

/** 从 <title> 里挑最像站点名的一段：按「像品牌名」打分，同分取更短的 */
export const pickTitleName = (rawTitle) => {
  const title = cleanText(rawTitle);
  if (!title) return '';

  const parts = splitTitle(title);
  const pool = parts.length ? parts : [title];
  const usable = pool.filter((part) => len(part) >= 2);
  const list = usable.length ? usable : pool;

  let best = list[0];
  let bestScore = scorePart(best, pool.indexOf(best));
  for (const part of list) {
    const score = scorePart(part, pool.indexOf(part));
    if (score > bestScore || (score === bestScore && len(part) < len(best))) {
      best = part;
      bestScore = score;
    }
  }
  return best;
};


const JSON_LD_WEBSITE = 'website';

/** 在 JSON-LD 里找 @type 含 WebSite 的 name（支持数组与 @graph） */
export const parseJsonLdName = (raw) => {
  if (!raw) return '';
  let data = null;
  try {
    data = JSON.parse(raw.replace(/^\s*<!--/, '').replace(/-->\s*$/, '').trim());
  } catch {
    return '';
  }

  const walk = (node, depth) => {
    if (!node || depth > 4) return '';
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = walk(item, depth + 1);
        if (hit) return hit;
      }
      return '';
    }
    if (typeof node !== 'object') return '';

    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    const isWebsite = types.some((type) => String(type || '').toLowerCase() === JSON_LD_WEBSITE);
    if (isWebsite) {
      const name = cleanText(node.name || node.alternateName || '');
      if (name) return name;
    }
    if (node['@graph']) {
      const hit = walk(node['@graph'], depth + 1);
      if (hit) return hit;
    }
    return '';
  };

  return walk(data, 0);
};

/** 名称优先级：og:site_name → application-name → apple-mobile-web-app-title → JSON-LD → title */
export const chooseName = ({ og, app, apple, jsonld, title }) => {
  const candidates = [
    ['og:site_name', cleanText(og)],
    ['application-name', cleanText(app)],
    ['apple-mobile-web-app-title', cleanText(apple)],
    ['json-ld', cleanText(jsonld)],
    ['title', pickTitleName(title)],
  ];

  for (const [source, value] of candidates) {
    const name = truncateName(value);
    if (name) return { name, source };
  }
  return { name: '', source: '' };
};

export const normalizeCharset = (label) => {
  const value = String(label || '')
    .trim()
    .toLowerCase()
    .replace(/^["']|["']$/g, '');
  if (!value) return 'utf-8';
  if (value === 'gb2312' || value === 'gbk' || value === 'x-gbk' || value === 'gb18030') return 'gb18030';
  if (value === 'big5' || value === 'big5-hkscs') return 'big5';
  return value;
};

/** 编码：响应头 charset 优先，其次 head 里的 <meta charset> / http-equiv */
export const sniffCharset = (contentType, prefix) => {
  const fromHeader = /charset\s*=\s*["']?([\w.:-]+)/i.exec(String(contentType || ''));
  if (fromHeader) return fromHeader[1];
  const fromMeta = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(String(prefix || ''));
  if (fromMeta) return fromMeta[1];
  return '';
};

/**
 * 解码。Workers 支持 GB18030 / Big5，所以绝大多数 GBK 站点能读对；
 * 但声明写错的站点很多（声明 GBK、实际 UTF-8），所以顺序是「先严格 UTF-8」，
 * 再按声明，再猜 GB18030 / Big5，取替换字符最少的那个；都不行就返回 null（回退域名）。
 */
export const decodeHtml = (bytes, label) => {
  const declared = String(label || '').trim();
  const charset = normalizeCharset(declared);
  const order = declared ? (charset === 'utf-8' ? ['utf-8'] : ['utf-8', charset, 'gb18030', 'big5']) : ['utf-8', 'gb18030', 'big5'];

  let best = null;
  for (const candidate of order) {
    let text = '';
    try {
      text = new TextDecoder(candidate).decode(bytes);
    } catch {
      continue;
    }
    let bad = 0;
    for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 0xfffd) bad += 1;
    if (bad === 0) return text;

    const ratio = bad / Math.max(text.length, 1);
    // 少量替换字符通常是 256KB 截断切在半个字符上，可以接受
    if (ratio <= 0.005) return text;
    if (!best || bad < best.bad) best = { text, bad, ratio };
  }

  if (!best) return null;
  return best.ratio > 0.005 ? null : best.text;
};

/* ------------------------------- 取页面 ------------------------------- */

class MetaError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/** 私有 / 保留 / 特殊用途网段，逐跳都要挡（含十进制、八进制、IPv4 映射写法） */
const PRIVATE_V4 = [
  /^0\./, // 0.0.0.0/8
  /^10\./,
  /^127\./,
  /^169\.254\./, // 链路本地，云元数据也在这里
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // 100.64.0.0/10
  /^192\.168\./,
  /^192\.0\./, // 192.0.0.0/24 等保留段
  /^198\.(1[89])\./, // 198.18.0.0/15
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^(22[4-9]|23\d|24\d|25[0-5])\./, // 组播 224/4 与保留 240/4
];

export const isPrivateHost = (hostname) => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === 'metadata.google.internal' || host.includes('%')) return true;

  // ::ffff:127.0.0.1 这类 IPv4 映射地址，拆出最后的点分地址再判一次；
  // URL 解析器本身也会把 2130706433 / 0x7f000001 规范化成点分十进制。
  const mapped = /^(?:0:){0,5}:?(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
  const v4 = mapped ? mapped[1] : host;
  // 只有「纯数字/点」的主机名才按 IP 判，否则 10.example.com 这种域名会被前缀误伤
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
  if (
    /^[\d.]+$/.test(v4) &&
    (PRIVATE_V4.some((pattern) => pattern.test(v4)) || /(^|\.)0\d/.test(v4))
  ) {
    return true;
  }

  if (host === '::' || host === '::1' || host.startsWith('::ffff:')) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) return true; // fc00::/7 唯一本地
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return true; // fe80::/10 链路本地
  return false;
};

/**
 * 目标地址的统一校验：入口和每一跳重定向都要过。
 * 只查入口的话，对方一个 302 就能把请求带到非常规端口或带凭据的地址上。
 */
const isAllowedTarget = (url, allowLocal) => {
  if (!/^https?:$/.test(url.protocol)) return false;
  if (!url.hostname || url.username || url.password) return false;
  if (url.port && !['80', '443'].includes(url.port)) return false;
  if (!allowLocal && isPrivateHost(url.hostname)) return false;
  return true;
};

const latin1 = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return out;
};

/** 只读到 </head>（或 256KB），读到就 cancel，不把整个页面拖下来 */
async function readHead(response) {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let tail = '';
  let stopped = false;

  try {
    while (size < MAX_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || !value.length) continue;

      const remain = MAX_BYTES - size;
      const chunk = value.length > remain ? value.subarray(0, remain) : value;
      chunks.push(chunk);
      size += chunk.length;

      const window = tail + latin1(chunk);
      if (/<\/head[\s>]/i.test(window)) {
        stopped = true;
        break;
      }
      tail = window.slice(-8);
    }
  } finally {
    if (stopped || size >= MAX_BYTES) {
      try {
        await reader.cancel();
      } catch {
        /* 已结束的流 cancel 会拒绝，忽略 */
      }
    }
  }

  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** 手动跟重定向，好控制「最多 5 跳」；5 秒超时覆盖整条链路 */
async function fetchPage(target, { allowLocal }) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  try {
    let current = target;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!isAllowedTarget(new URL(current), allowLocal)) throw new MetaError('blocked');

      const response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': BROWSER_UA,
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new MetaError('error');
        try {
          current = new URL(location, current).toString();
        } catch {
          throw new MetaError('error');
        }
        continue;
      }

      if (response.status !== 200) {
        throw new MetaError(response.status === 403 || response.status === 429 || response.status >= 500 ? 'blocked' : 'error');
      }

      const contentType = response.headers.get('content-type') || '';
      if (!/text\/html|application\/xhtml/i.test(contentType)) throw new MetaError('not_html');

      const bytes = await readHead(response);
      return { bytes, url: current, contentType };
    }

    throw new MetaError('blocked');
  } catch (error) {
    if (timedOut || error?.name === 'AbortError' || error?.name === 'TimeoutError') throw new MetaError('timeout');
    if (error instanceof MetaError) throw error;
    throw new MetaError('error');
  } finally {
    clearTimeout(timer);
  }
}

/** 用 HTMLRewriter 只抓 head 需要的几个字段（不构造 DOM、不读 body 文本节点） */
async function parsePage(html, baseUrl, allowLocal = false) {
  const fields = { og: '', app: '', apple: '', title: '' };
  const titleParts = [];
  const ldParts = [];
  let iconHref = '';
  let iconScore = -1;

  const rewriter = new HTMLRewriter()
    .on('meta', {
      element(element) {
        const content = element.getAttribute('content');
        if (!content) return;
        const key = (element.getAttribute('property') || element.getAttribute('name') || '').trim().toLowerCase();
        if (key === 'og:site_name') {
          if (!fields.og) fields.og = content;
        } else if (key === 'application-name') {
          if (!fields.app) fields.app = content;
        } else if (key === 'apple-mobile-web-app-title') {
          if (!fields.apple) fields.apple = content;
        }
      },
    })
    .on('title', {
      text(chunk) {
        titleParts.push(chunk.text);
      },
    })
    .on('script[type="application/ld+json"]', {
      text(chunk) {
        if (ldParts.length < 40) ldParts.push(chunk.text);
      },
    })
    .on('link', {
      element(element) {
        const rel = (element.getAttribute('rel') || '').toLowerCase();
        if (!rel.includes('apple-touch-icon')) return;
        const href = element.getAttribute('href');
        if (!href) return;
        // sizes 里数字大的优先（180x180 优于 76x76），没写 sizes 的按声明顺序
        const match = /(\d+)\s*[x×]\s*\d+/i.exec(element.getAttribute('sizes') || '');
        const score = match ? Number(match[1]) : 0;
        if (score > iconScore) {
          iconScore = score;
          iconHref = href;
        }
      },
    });

  await rewriter.transform(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })).text();

  let icon = '';
  if (iconHref && iconHref.length <= 2048) {
    try {
      const resolved = new URL(iconHref, baseUrl);
      const url = resolved.toString();
      // 前端会直接拿它当 <img src>：只放 http(s)、非内网、长度可控的地址出去
      if (
        /^https?:$/.test(resolved.protocol) &&
        (allowLocal || !isPrivateHost(resolved.hostname)) &&
        url.length <= 2048
      ) {
        icon = url;
      }
    } catch {
      icon = '';
    }
  }

  return {
    fields: { ...fields, title: titleParts.join(''), jsonld: parseJsonLdName(ldParts.join('')) },
    icon,
  };
}

/* ------------------------------- 入口 ------------------------------- */

/**
 * 限流计数：KV 是最终一致的，写入后同一分钟内还可能读到旧值（各 colo 的读缓存），
 * 光靠 KV 会让额度形同虚设。所以叠一层 isolate 内的计数，取两者较大值：
 * 单实例能精确卡住，跨实例由 KV 兜住。
 * KV 只在第 1 / 一半 / 满额 三个节点写，其余请求纯内存，避免抓几个站点就打空当天写额度。
 */
const LOCAL_HITS = new Map();
const RATE_MID = Math.ceil(RATE_LIMIT / 2);

async function bumpRate(env, uid) {
  const minute = Math.floor(Date.now() / 60000);
  const localKey = `${uid}:${minute}`;
  const local = (LOCAL_HITS.get(localKey) || 0) + 1;
  LOCAL_HITS.set(localKey, local);

  if (LOCAL_HITS.size > 500) {
    for (const key of LOCAL_HITS.keys()) {
      if (!key.endsWith(`:${minute}`)) LOCAL_HITS.delete(key);
    }
  }

  if (local > RATE_LIMIT) return false;

  // 中间的请求不落 KV：本地计数已经能精确拒绝，KV 只负责让别的实例看到起点与中段进度
  if (local !== 1 && local !== RATE_MID && local !== RATE_LIMIT) return true;

  const bucket = `site-meta:rl:${uid}:${minute}`;
  const stored = Number(await env.NAV_KV.get(bucket).catch(() => '0')) || 0;
  const used = Math.max(stored, local);
  if (used > RATE_LIMIT) return false;

  await env.NAV_KV.put(bucket, String(used), { expirationTtl: RATE_TTL }).catch(() => {});
  return true;
}

export async function handleSiteMeta(env, request, uid) {
  const requestUrl = new URL(request.url);
  const raw = (requestUrl.searchParams.get('url') || '').trim().slice(0, 2048);

  let target = null;
  try {
    target = new URL(raw);
  } catch {
    return json({ name: '', icon: null, source: 'fallback', reason: 'invalid' });
  }

  const domain = target.hostname.toLowerCase().replace(/^www\./, '');
  // 只允许常规 Web 端口、不带凭据：别让这个代取接口变成打任意端口的探针
  if (
    !/^https?:$/.test(target.protocol) ||
    !domain ||
    (target.port && !['80', '443'].includes(target.port)) ||
    target.username ||
    target.password
  ) {
    return json({ name: '', icon: null, source: 'fallback', reason: 'invalid' });
  }

  const fallback = (reason) => json({ name: domain, icon: null, source: 'fallback', reason });

  // 本地开发时允许打本机地址（生产环境 CF 网络本来也到不了内网）；
  // 顺手把缓存键改成带路径，方便本地一个 127.0.0.1 mock 上开多个测试页。
  const inboundHost = requestUrl.hostname;
  const allowLocal = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/.test(inboundHost);

  // 1) KV：成功半年、失败 1 天。命中失败缓存时直接回退，不再打扰对方站点。
  const key = allowLocal ? `site-meta:dev:${target.host}${target.pathname}` : cacheKey(domain);
  const cached = await env.NAV_KV.get(key, 'json').catch(() => null);
  if (cached && cached.name) {
    if (cached.ok) return json({ name: cached.name, icon: cached.icon || null, source: cached.source || 'cache' });
    return fallback(cached.reason || 'error');
  }

  // 2) 限流（只算真正回源的请求，命中缓存不占额度）
  const allowed = await bumpRate(env, uid);
  if (!allowed) return fallback('rate_limited');

  let result;
  try {
    const page = await fetchPage(target.toString(), { allowLocal });
    const charset = sniffCharset(page.contentType, latin1(page.bytes.subarray(0, 4096)));
    const html = decodeHtml(page.bytes, charset);
    // 编解码不了就别硬猜，回退域名，绝不输出乱码名称
    if (!html) throw new MetaError('error');

    const { fields, icon } = await parsePage(html, page.url, allowLocal);
    const picked = chooseName(fields);

    result = picked.name
      ? { name: picked.name, icon: icon || null, source: picked.source, ok: true }
      : { name: domain, icon: null, source: 'fallback', ok: false, reason: 'error' };
  } catch (error) {
    result = {
      name: domain,
      icon: null,
      source: 'fallback',
      ok: false,
      reason: error instanceof MetaError ? error.reason : 'error',
    };
  }

  await env.NAV_KV.put(key, JSON.stringify(result), { expirationTtl: result.ok ? OK_TTL : FAIL_TTL }).catch(() => {});

  if (!result.ok) return fallback(result.reason);
  return json({ name: result.name, icon: result.icon, source: result.source });
}
