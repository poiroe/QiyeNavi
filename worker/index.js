import {
  ADMIN_COOKIE,
  RATE_LIMIT_MESSAGE,
  SESSION_COOKIE,
  bad,
  clearLoginFailures,
  clientIp,
  cookie,
  createAdminCookie,
  createSessionCookie,
  hashPassword,
  isAdmin,
  isHttps,
  isRateLimited,
  json,
  now,
  randomCode,
  randomId,
  readJson,
  readSession,
  recordLoginFailure,
  timingSafeEqual,
} from './util.js';
import { handleBackground, handleWeather } from './weather.js';
import { handleSiteMeta } from './siteMeta.js';

const MAX_STATE_BYTES = 200 * 1024;
const ICON_KEY = (uid) => `icons:${uid}`;

const requireUser = async (request, env) => {
  const uid = await readSession(request, env);
  if (!uid) return null;
  return uid;
};

/* ------------------------------- 账号 ------------------------------- */

async function handleRegister(request, env) {
  if (!env.PASSWORD_PEPPER || !env.ADMIN_PASSWORD) {
    return bad('服务端未配置密码密钥', 500);
  }

  const body = await readJson(request);
  const code = String(body?.code || '').trim().toUpperCase();
  const password = String(body?.password || '');

  if (!code) return bad('请填写邀请码');
  if (password.length < 6) return bad('密码至少 6 位', 400, 'password_short');
  if (password.length > 128) return bad('密码过长');

  const digest = await hashPassword(password, env.PASSWORD_PEPPER);

  const existing = await env.NAV_DB.prepare('SELECT id FROM users WHERE password_hash = ?')
    .bind(digest)
    .first();
  if (existing) return bad('请更换密码', 409, 'password_taken');

  const invite = await env.NAV_DB.prepare(
    'SELECT code, expires_at, used_at FROM invites WHERE code = ?'
  )
    .bind(code)
    .first();

  if (!invite || invite.used_at) return bad('邀请码无效或已被使用', 400, 'invite_invalid');
  if (Number(invite.expires_at) < now()) return bad('邀请码已过期', 400, 'invite_expired');

  const uid = randomId();
  const stamp = now();

  const marked = await env.NAV_DB.prepare(
    'UPDATE invites SET used_at = ?, used_by = ? WHERE code = ? AND used_at IS NULL AND expires_at > ?'
  )
    .bind(stamp, uid, code, stamp)
    .run();

  if (!marked.meta || marked.meta.changes !== 1) {
    return bad('邀请码无效或已被使用', 400, 'invite_invalid');
  }

  try {
    await env.NAV_DB.prepare(
      'INSERT INTO users (id, password_hash, created_at) VALUES (?, ?, ?)'
    )
      .bind(uid, digest, stamp)
      .run();
  } catch {
    return bad('请更换密码', 409, 'password_taken');
  }

  const cookieValue = await createSessionCookie(env, uid, request);
  return json({ ok: true, userId: uid }, { headers: { 'set-cookie': cookieValue } });
}

async function handleLogin(request, env) {
  if (!env.PASSWORD_PEPPER) return bad('服务端未配置密码密钥', 500);

  const ip = clientIp(request);
  if (await isRateLimited(env, ip)) {
    return bad(RATE_LIMIT_MESSAGE, 429, 'rate_limited');
  }

  const body = await readJson(request);
  const password = String(body?.password || '');
  if (!password) return bad('请输入密码');

  const digest = await hashPassword(password, env.PASSWORD_PEPPER);
  const user = await env.NAV_DB.prepare('SELECT id FROM users WHERE password_hash = ?')
    .bind(digest)
    .first();

  if (!user) {
    await recordLoginFailure(env, ip);
    return bad('密码不正确', 401, 'bad_password');
  }

  await clearLoginFailures(env, ip);
  await env.NAV_DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?')
    .bind(now(), user.id)
    .run();

  const cookieValue = await createSessionCookie(env, user.id, request);
  return json({ ok: true, userId: user.id }, { headers: { 'set-cookie': cookieValue } });
}

async function handleLogout(request) {
  const headers = new Headers();
  headers.append('set-cookie', cookie(SESSION_COOKIE, '', { maxAge: 0, secure: isHttps(request) }));
  headers.append('set-cookie', cookie(ADMIN_COOKIE, '', { maxAge: 0, secure: isHttps(request) }));
  return json({ ok: true }, { headers });
}

/* ------------------------------- 用户数据 ------------------------------- */

async function handleGetState(request, env, uid) {
  const row = await env.NAV_DB.prepare('SELECT data, updated_at FROM user_state WHERE user_id = ?')
    .bind(uid)
    .first();

  if (!row) return json({ data: null, updatedAt: null });

  let data = null;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = null;
  }
  return json({ data, updatedAt: row.updated_at });
}

async function handlePutState(request, env, uid) {
  const body = await readJson(request);
  if (!body || typeof body.data !== 'object' || body.data === null) {
    return bad('数据格式不正确');
  }

  const serialized = JSON.stringify(body.data);
  if (serialized.length > MAX_STATE_BYTES) return bad('数据过大', 413);

  const stamp = now();
  await env.NAV_DB.prepare(
    `INSERT INTO user_state (user_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
  )
    .bind(uid, serialized, stamp)
    .run();

  return json({ ok: true, updatedAt: stamp });
}

/* ------------------------------- 图标缓存 ------------------------------- */

async function handleGetIcons(request, env, uid) {
  const url = new URL(request.url);
  const domains = (url.searchParams.get('domains') || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 60);

  if (!domains.length) return json({ items: {} });

  const map = (await env.NAV_KV.get(ICON_KEY(uid), 'json')) || {};
  const stamp = now();
  const items = {};
  for (const domain of domains) {
    const entry = map[domain];
    if (entry && Number(entry.e) > stamp) items[domain] = entry;
  }
  return json({ items });
}

async function handlePutIcons(request, env, uid) {
  const body = await readJson(request);
  const incoming = body?.items;
  if (!incoming || typeof incoming !== 'object') return bad('数据格式不正确');

  const map = (await env.NAV_KV.get(ICON_KEY(uid), 'json')) || {};
  const stamp = now();
  let changed = 0;

  for (const [rawDomain, entry] of Object.entries(incoming).slice(0, 80)) {
    const domain = String(rawDomain).toLowerCase().slice(0, 120);
    if (!domain || !entry) continue;
    const type = entry.t === 'text' ? 'text' : 'url';
    const value = String(entry.v || '').slice(0, 500);
    if (!value) continue;
    if (map[domain] && map[domain].v === value && Number(map[domain].e) > stamp) continue;
    map[domain] = { t: type, v: value, e: stamp + (type === 'text' ? 7 * 86400000 : 30 * 86400000) };
    changed += 1;
  }

  if (!changed) return json({ ok: true, written: 0 });

  // 清理过期项，避免 KV 值无限增长
  for (const domain of Object.keys(map)) {
    if (Number(map[domain].e) <= stamp) delete map[domain];
  }

  await env.NAV_KV.put(ICON_KEY(uid), JSON.stringify(map));
  return json({ ok: true, written: changed });
}

async function handleClearIcons(env, uid) {
  await env.NAV_KV.delete(ICON_KEY(uid));
  return json({ ok: true });
}

/* ------------------------------- 管理后台 ------------------------------- */

async function handleAdminLogin(request, env) {
  if (!env.ADMIN_PASSWORD) return bad('服务端未配置管理员密码', 500);
  const body = await readJson(request);
  const password = String(body?.password || '');
  if (!timingSafeEqual(password, env.ADMIN_PASSWORD)) {
    return bad('管理员密码不正确', 401);
  }
  const cookieValue = await createAdminCookie(env, request);
  return json({ ok: true }, { headers: { 'set-cookie': cookieValue } });
}

async function handleAdminInvites(request, env) {
  if (!(await isAdmin(request, env))) return bad('未登录', 401);

  if (request.method === 'POST') {
    const code = randomCode(8);
    const stamp = now();
    const expiresAt = stamp + 7 * 86400000;
    await env.NAV_DB.prepare(
      'INSERT INTO invites (code, created_at, expires_at) VALUES (?, ?, ?)'
    )
      .bind(code, stamp, expiresAt)
      .run();
    return json({ ok: true, invite: { code, createdAt: stamp, expiresAt, usedAt: null } });
  }

  const rows = await env.NAV_DB.prepare(
    'SELECT code, created_at, expires_at, used_at FROM invites ORDER BY created_at DESC LIMIT 60'
  ).all();

  const items = (rows.results || []).map((row) => ({
    code: row.code,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
  }));

  const stats = await env.NAV_DB.prepare(
    'SELECT COUNT(*) AS total, SUM(CASE WHEN used_at IS NOT NULL THEN 1 ELSE 0 END) AS used FROM invites'
  ).first();

  return json({ items, stats: { total: Number(stats?.total || 0), used: Number(stats?.used || 0) } });
}

/* ------------------------------- 路由 ------------------------------- */

const api = async (request, env) => {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/api';
  const method = request.method;

  if (path === '/api/health') return json({ ok: true });

  if (path === '/api/background') return handleBackground(env, request);

  if (path === '/api/admin/login' && method === 'POST') return handleAdminLogin(request, env);
  if (path === '/api/admin/invites') return handleAdminInvites(request, env);
  if (path === '/api/admin/session') {
    return json({ ok: await isAdmin(request, env) });
  }
  if (path === '/api/admin/logout' && method === 'POST') {
    return json(
      { ok: true },
      { headers: { 'set-cookie': cookie(ADMIN_COOKIE, '', { maxAge: 0, secure: isHttps(request) }) } }
    );
  }

  if (path === '/api/auth/register' && method === 'POST') return handleRegister(request, env);
  if (path === '/api/auth/login' && method === 'POST') return handleLogin(request, env);
  if (path === '/api/auth/logout' && method === 'POST') return handleLogout(request, env);

  if (path === '/api/session') {
    const uid = await requireUser(request, env);
    if (!uid) return json({ userId: null }, { status: 401 });
    return json({ userId: uid });
  }

  const uid = await requireUser(request, env);
  if (!uid) return bad('未登录', 401, 'unauthorized');

  if (path === '/api/state') {
    if (method === 'GET') return handleGetState(request, env, uid);
    if (method === 'PUT') return handlePutState(request, env, uid);
  }

  if (path === '/api/icons') {
    if (method === 'GET') return handleGetIcons(request, env, uid);
    if (method === 'POST') return handlePutIcons(request, env, uid);
    if (method === 'DELETE') return handleClearIcons(env, uid);
  }

  if (path === '/api/weather') return handleWeather(request, env);

  // 需要登录：由上面 requireUser 挡住，未登录到不了这里
  if (path === '/api/site-meta') return handleSiteMeta(env, request, uid);

  return bad('接口不存在', 404);
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (url.pathname.startsWith('/api/')) {
        return await api(request, env);
      }

      if (url.pathname === '/admin' || url.pathname === '/admin/') {
        return env.ASSETS.fetch(new URL('/admin.html', url).toString());
      }

      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error('worker error', error);
      return json({ error: '服务异常，请稍后再试' }, { status: 500 });
    }
  },
};
