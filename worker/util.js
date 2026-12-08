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

export const readJson = async (request) => {
  try {
    return await request.json();
  } catch {
    return null;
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

/**
 * 登录限流：同一 IP 连续失败 5 次锁定 15 分钟（KV + TTL）。
 * 只做 KV 原子计数，不做额外哈希，避免占用 CPU。
 */
const LOCK_LIMIT = 5;
const LOCK_TTL = 15 * SECONDS.minute;

export const isRateLimited = async (env, ip) => {
  const raw = await env.NAV_KV.get(`rl:${ip}`);
  return raw != null && Number(raw) >= LOCK_LIMIT;
};

export const recordLoginFailure = async (env, ip) => {
  const key = `rl:${ip}`;
  const raw = await env.NAV_KV.get(key);
  const count = (raw ? Number(raw) : 0) + 1;
  await env.NAV_KV.put(key, String(count), { expirationTtl: LOCK_TTL });
  return count;
};

export const clearLoginFailures = async (env, ip) => {
  await env.NAV_KV.delete(`rl:${ip}`);
};

export const RATE_LIMIT_MESSAGE = '尝试次数过多，请 15 分钟后再试';
