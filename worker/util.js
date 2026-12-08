const encoder = new TextEncoder();

const buildHeaders = (extra) => {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  headers.set('cache-control', 'no-store');
  if (extra instanceof Headers) {
    extra.forEach((value, key) => headers.append(key, value));
  } else if (extra) {
    for (const [key, value] of Object.entries(extra)) headers.append(key, value);
  }
  return headers;
};

export const json = (data, init = {}) =>
  new Response(JSON.stringify(data), {
    status: init.status || 200,
    headers: buildHeaders(init.headers),
  });

export const bad = (message, status = 400, code) => json({ error: message, code }, { status });

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * 流式读 body，超过 1MB 立刻断流，不让一个超大请求把 JSON.parse 和内存吃满。
 * 前端 state 上限是 200K 字符（中文最多约 600KB），1MB 留足余量又挡得住刷子。
 */
export const readJson = async (request) => {
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
};

/**
 * 所有外部回源统一带硬超时。Workers 的 fetch 没有默认短超时，
 * 上游挂起时请求会一直挂着占并发，前端也只能一直转圈。
 */
export const fetchWithTimeout = async (url, init = {}, ms = 5000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

export const parseCookies = (request) => {
  const raw = request.headers.get('cookie') || '';
  const out = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
};

export const cookie = (name, value, { maxAge = 0, secure = true } = {}) => {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge >= 0) parts.push(`Max-Age=${maxAge}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
};

export const isHttps = (request) => new URL(request.url).protocol === 'https:';

export const now = () => Date.now();

export const randomId = () => crypto.randomUUID();

export const randomCode = (length = 8) => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
};

export const toHex = (buffer) =>
  Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

export const hmac = async (secret, message) => {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return toHex(sig);
};

export const timingSafeEqual = (a, b) => {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
};

export const clientIp = (request) =>
  request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'unknown';

export const SECONDS = { minute: 60, hour: 3600, day: 86400 };

/** 单次 HMAC-SHA256 计算密码摘要：Worker 免费版 CPU 预算内（不做多次迭代）。 */
export const hashPassword = (password, pepper) => hmac(pepper, `pwd:${password}`);

export const SESSION_TTL = 30 * SECONDS.day;
export const SESSION_COOKIE = 'nav_session';
export const ADMIN_COOKIE = 'nav_admin';
export const ADMIN_TTL = 12 * SECONDS.hour;

const signSession = (uid, exp, pepper) => hmac(pepper, `sess:${uid}:${exp}`);

export const createSessionCookie = async (env, uid, request) => {
  const exp = Math.floor(now() / 1000) + SESSION_TTL;
  const sig = await signSession(uid, exp, env.PASSWORD_PEPPER);
  return cookie(SESSION_COOKIE, `${uid}.${exp}.${sig}`, {
    maxAge: SESSION_TTL,
    secure: isHttps(request),
  });
};

export const readSession = async (request, env) => {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [uid, expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!uid || !Number.isFinite(exp) || exp * 1000 < now()) return null;
  const expected = await signSession(uid, exp, env.PASSWORD_PEPPER);
  if (!timingSafeEqual(sig, expected)) return null;
  return uid;
};

export const createAdminCookie = async (env, request) => {
  const exp = Math.floor(now() / 1000) + ADMIN_TTL;
  const sig = await hmac(env.PASSWORD_PEPPER, `admin:${exp}`);
  return cookie(ADMIN_COOKIE, `${exp}.${sig}`, { maxAge: ADMIN_TTL, secure: isHttps(request) });
};

export const isAdmin = async (request, env) => {
  const token = parseCookies(request)[ADMIN_COOKIE];
  if (!token) return false;
  const [expRaw, sig] = token.split('.');
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp * 1000 < now()) return false;
  const expected = await hmac(env.PASSWORD_PEPPER, `admin:${exp}`);
  return timingSafeEqual(sig, expected);
};

/* ---------------------------- 限流（isolate 内存） ---------------------------- */

/**
 * KV 免费额度每天只有 1000 次写，而且读有分钟级边缘缓存（写完之后同一分钟还可能读到旧值）。
 * 所以「每次请求都写一次 KV」的计数方式既不准，又能在几十秒内把当天额度打空。
 * 所有高频计数一律放在 isolate 内存里，KV 只在关键节点写一次，只当跨实例的兜底。
 */

/** 固定窗口计数：key + 当前窗口号，超上限即拒绝。单实例精确，跨实例不共享。 */
export const createRateLimiter = ({ limit, window }) => {
  const hits = new Map();
  const check = (key) => {
    const slot = Math.floor(now() / (window * 1000));
    const id = `${key}:${slot}`;
    const count = (hits.get(id) || 0) + 1;
    hits.set(id, count);

    if (hits.size > 1000) {
      for (const item of hits.keys()) if (!item.endsWith(`:${slot}`)) hits.delete(item);
    }
    return { count, allowed: count <= limit };
  };

  // 认证成功后清零，否则「管理员一天多登几次后台」也会把额度耗光、把自己锁在门外
  check.reset = (key) => {
    const slot = Math.floor(now() / (window * 1000));
    hits.delete(`${key}:${slot}`);
  };
  return check;
};

/** 最小间隔：同一 key 在 ms 内只放行一次，被拒的请求不刷新时间戳（狂刷也不会放宽）。 */
export const createThrottle = (ms) => {
  const last = new Map();
  return (key) => {
    const stamp = now();
    const prev = last.get(key) || 0;
    if (stamp - prev < ms) return false;
    last.set(key, stamp);

    if (last.size > 1000) {
      for (const [item, at] of last) if (stamp - at > ms * 4) last.delete(item);
    }
    return true;
  };
};

/**
 * 登录限流：同一 IP 连续失败 5 次锁定 15 分钟。
 * 计数只在 isolate 内存里累加，只有「刚触顶」的那一次落 KV（标记已锁定）；
 * 判定锁定先看本地，再看一次 KV（别的实例可能已经锁了），锁定期内的请求不再产生任何写。
 */
const LOCK_LIMIT = 5;
const LOCK_WINDOW = 15 * SECONDS.minute;
const RL_KEY = (ip) => `rl:${ip}`;

const failures = new Map(); // ip -> { count, last, lockedUntil, synced }
let failureSweep = 0;

const pruneFailures = (stamp) => {
  if (failures.size < 1000) return;
  failureSweep += 1;
  if (failureSweep % 50 !== 0) return;
  for (const [ip, rec] of failures) {
    if (!rec.lockedUntil && stamp - rec.last > LOCK_WINDOW) failures.delete(ip);
  }
};

const localLocked = (ip, stamp) => {
  const rec = failures.get(ip);
  if (!rec) return false;
  if (rec.lockedUntil > stamp) return true;
  if (stamp - rec.last > LOCK_WINDOW) failures.delete(ip);
  return false;
};

export const isRateLimited = async (env, ip) => {
  const stamp = now();
  if (localLocked(ip, stamp)) return true;

  const raw = await env.NAV_KV.get(RL_KEY(ip)).catch(() => null);
  if (raw == null) return false;

  // 别的实例已经锁了这个 IP：本地也记一份，接下来这段时间不再读 KV
  const rec = failures.get(ip) || { count: LOCK_LIMIT, last: stamp };
  rec.lockedUntil = stamp + LOCK_WINDOW;
  rec.synced = true;
  failures.set(ip, rec);
  return true;
};

export const recordLoginFailure = async (env, ip) => {
  const stamp = now();
  const prev = failures.get(ip);
  const fresh = !prev || stamp - prev.last > LOCK_WINDOW;
  const count = (fresh ? 0 : prev.count) + 1;

  const next = { count, last: stamp, lockedUntil: fresh ? 0 : prev.lockedUntil || 0, synced: !!prev?.synced };

  if (count >= LOCK_LIMIT) {
    next.lockedUntil = stamp + LOCK_WINDOW;
    if (count === LOCK_LIMIT) {
      next.synced = true;
      await env.NAV_KV.put(RL_KEY(ip), 'locked', { expirationTtl: LOCK_WINDOW }).catch(() => {});
    }
  }

  failures.set(ip, next);
  pruneFailures(stamp);
  return count;
};

export const clearLoginFailures = async (env, ip) => {
  const rec = failures.get(ip);
  failures.delete(ip);
  // 只有真的往 KV 写过才需要删，正常登录不产生写操作
  if (rec?.synced) await env.NAV_KV.delete(RL_KEY(ip)).catch(() => {});
};

export const RATE_LIMIT_MESSAGE = '尝试次数过多，请 15 分钟后再试';
