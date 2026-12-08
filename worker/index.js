import {
  ADMIN_COOKIE,
  RATE_LIMIT_MESSAGE,
  SESSION_COOKIE,
  bad,
  clearLoginFailures,
  clientIp,
  cookie,
  createAdminCookie,
  createRateLimiter,
  createSessionCookie,
  createThrottle,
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
import { handleFavicon } from './favicon.js';
import { handleBackground, handleWeather } from './weather.js';
import { handleSiteMeta } from './siteMeta.js';

const MAX_STATE_BYTES = 200 * 1024;
const ICON_KEY = (uid) => `icons:${uid}`;
const ICON_TTL = 180 * 86400000; // 与前端 localStorage 一致：图标解析结果缓存半年

const TOO_FREQUENT = '操作过于频繁，请稍后再试';

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i;

const hostOf = (value) => {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/**
 * 本站请求校验：壁纸接口和壁纸文件只对自家页面开放，挡住外站热链与裸脚本刷图。
 * 浏览器同源请求一定带 Sec-Fetch-Site: same-origin，Referer 主机名与当前请求一致。
 * 本地开发（wrangler dev）直接放行。伪造请求头仍可绕过，额度保护由上面的 IP 闸门兜底。
 */
const isOwnSiteRequest = (request) => {
  const host = new URL(request.url).hostname.toLowerCase();
  if (LOCAL_HOSTS.test(host)) return true;

  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  if (origin && hostOf(origin) !== host) return false;
  if (referer && hostOf(referer) !== host) return false;

  const site = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (site === 'cross-site' || site === 'none') return false; // none = 地址栏直接开图片，不算子资源
  if (site === 'same-origin' || site === 'same-site') return true;
  return Boolean(origin || referer); // 老浏览器不发 Sec-Fetch-Site：至少有匹配的同源来源
};

/**
 * 写接口的 CSRF 校验。Cookie 是 SameSite=Lax，跨站 POST 带不上，
 * 但同区的其他子域名算 same-site、Cookie 照样带，所以不能只靠 SameSite。
 * 浏览器发的写请求一定带 Origin，同源页面带的是本站 Origin；
 * 没有 Origin 的是非浏览器客户端（curl 等），它本来就得自己带 Cookie，不构成 CSRF。
 * Origin 要连端口和协议一起比：只比主机名的话，同主机不同端口（如 :8080）上的页面
 * 在不带 Sec-Fetch-Site 的老浏览器里会被当成同源。
 */
const isAllowedMutation = (request) => {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.test(host)) return true;

  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const source = new URL(origin);
      // 浏览器发来的 Origin 只有协议 + 主机（可带端口）；带路径、查询串或片段的都不是合法同源头
      const wellFormed = /^https?:\/\/[^/?#]+$/i.test(origin);
      if (!wellFormed || source.host.toLowerCase() !== url.host.toLowerCase() || source.protocol !== url.protocol) {
        return false;
      }
    } catch {
      return false; // null / 非法值
    }
  }

  const site = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (site === 'same-site' || site === 'cross-site') return false;
  return true;
};

/**
 * 入口限流：都靠 isolate 内存计数，不写 KV。
 * 免费额度（KV 1000 写/天、D1 10 万请求/天）不能被一个 IP 打空，
 * 所以既有「所有 API 的总闸门」，也有针对会写库/写 KV/出站的专项限制。
 */
const globalIpLimit = createRateLimiter({ limit: 180, window: 60 });
const registerLimit = createRateLimiter({ limit: 10, window: 10 * 60 });
const adminLoginLimit = createRateLimiter({ limit: 5, window: 15 * 60 });
const loginLimit = createRateLimiter({ limit: 20, window: 60 });
const backgroundLimit = createRateLimiter({ limit: 30, window: 60 });
// 图标代理每次未命中缓存都会回源 Google，比普通只读接口贵；命中 Cache 的请求也计入，
// 免得有人拿不同域名反复穿透。首页批量解析一般走不到这一级。
const faviconLimit = createRateLimiter({ limit: 60, window: 60 });
const inviteLimit = createRateLimiter({ limit: 10, window: 60 });
const readStateLimit = createRateLimiter({ limit: 60, window: 60 });
const stateLimit = createRateLimiter({ limit: 30, window: 60 });
// 3 秒间隔本身就是 20 次/分钟的上限，这里保持一致，别让首次批量解析图标被第二条规则误伤
const iconsLimit = createRateLimiter({ limit: 20, window: 60 });
const MAX_UNUSED_INVITES = 100;
const stateGap = createThrottle(1000);
const iconsGap = createThrottle(3000);
const iconDeleteGap = createThrottle(3000);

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

  // 注册要查两次 D1（密码重复 + 邀请码），匿名可打，必须先挡一道
  if (!registerLimit(clientIp(request)).allowed) {
    return bad(TOO_FREQUENT, 429, 'rate_limited');
  }

  const body = await readJson(request);
  const code = String(body?.code || '').trim().toUpperCase().slice(0, 64);
  const password = String(body?.password || '');

  if (!code) return bad('请填写邀请码');
  if (password.length < 6) return bad('密码至少 6 位', 400, 'password_short');
  if (password.length > 128) return bad('密码过长');

  // 先验邀请码再查密码是否占用：否则没邀请码的人也能拿注册接口探「这个密码有没有人在用」
  const invite = await env.NAV_DB.prepare(
    'SELECT code, expires_at, used_at FROM invites WHERE code = ?'
  )
    .bind(code)
    .first();

  if (!invite || invite.used_at) return bad('邀请码无效或已被使用', 400, 'invite_invalid');
  if (Number(invite.expires_at) < now()) return bad('邀请码已过期', 400, 'invite_expired');

  const digest = await hashPassword(password, env.PASSWORD_PEPPER);

  const existing = await env.NAV_DB.prepare('SELECT id FROM users WHERE password_hash = ?')
    .bind(digest)
    .first();
  if (existing) return bad('请更换密码', 409, 'password_taken');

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
  // 成功登录也会写一次 D1（last_login_at），单靠失败锁定挡不住拿着正确密码反复刷
  if (!loginLimit(ip).allowed) return bad(TOO_FREQUENT, 429, 'rate_limited');
  if (await isRateLimited(env, ip)) {
    return bad(RATE_LIMIT_MESSAGE, 429, 'rate_limited');
  }

  const body = await readJson(request);
  const password = String(body?.password || '');
  if (!password) return bad('请输入密码');
  if (password.length > 128) return bad('密码过长');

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
  if (!readStateLimit(uid).allowed) return bad(TOO_FREQUENT, 429, 'rate_limited');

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
  // 一次拖拽可能连发几十条保存请求：先拦 1 秒内的重复，再限每分钟次数，避免把 D1 写额度刷空
  if (!stateLimit(uid).allowed || !stateGap(uid)) return bad(TOO_FREQUENT, 429, 'rate_limited');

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
  const raw = (url.searchParams.get('domains') || '').slice(0, 2048);
  const domains = raw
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
  // 每次都会 put 一次 KV，必须限流：5 次拖拽就会写 5 次额度
  if (!iconsLimit(uid).allowed || !iconsGap(uid)) return bad(TOO_FREQUENT, 429, 'rate_limited');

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
    map[domain] = { t: type, v: value, e: stamp + ICON_TTL };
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
  // KV 的 delete 和 put 一样计入写额度，不能让人无限点「清空图标缓存」
  if (!iconsLimit(uid).allowed || !iconDeleteGap(uid)) return bad(TOO_FREQUENT, 429, 'rate_limited');
  await env.NAV_KV.delete(ICON_KEY(uid));
  return json({ ok: true });
}

/* ------------------------------- 管理后台 ------------------------------- */

async function handleAdminLogin(request, env) {
  if (!env.ADMIN_PASSWORD) return bad('服务端未配置管理员密码', 500);

  // 管理员密码是单一静态口令，没有锁定就等于是可无限次的在线爆破（拿到就能无限生成邀请码）
  const ip = clientIp(request);
  if (!adminLoginLimit(ip).allowed) {
    return bad(RATE_LIMIT_MESSAGE, 429, 'rate_limited');
  }

  const body = await readJson(request);
  const password = String(body?.password || '');
  if (password.length > 128) return bad('密码过长');
  if (!timingSafeEqual(password, env.ADMIN_PASSWORD)) {
    return bad('管理员密码不正确', 401);
  }

  // 登录成功清零，避免正常管理员多次登录被自己的限流锁住
  adminLoginLimit.reset(ip);
  const cookieValue = await createAdminCookie(env, request);
  return json({ ok: true }, { headers: { 'set-cookie': cookieValue } });
}

async function handleAdminInvites(request, env) {
  if (!(await isAdmin(request, env))) return bad('未登录', 401);

  if (request.method === 'POST') {
    // 拿到 admin 会话后能无限 INSERT：既要限频率，也要给未使用邀请码一个总量上限
    if (!inviteLimit(clientIp(request)).allowed) return bad(TOO_FREQUENT, 429, 'rate_limited');
    const stamp = now();
    const pending = await env.NAV_DB.prepare(
      'SELECT COUNT(*) AS n FROM invites WHERE used_at IS NULL AND expires_at > ?'
    )
      .bind(stamp)
      .first();
    if (Number(pending?.n || 0) >= MAX_UNUSED_INVITES) {
      return bad('未使用的邀请码过多，请先清理', 429, 'invite_cap');
    }

    const code = randomCode(8);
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
  const ip = clientIp(request);

  // 总闸门：匿名也能打的 health / admin/session / logout 等只读入口一并兜住，
  // 免得有人拿最便宜的接口把 Worker 请求数刷光
  if (!globalIpLimit(ip).allowed) return bad(TOO_FREQUENT, 429, 'rate_limited');

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !isAllowedMutation(request)) {
    return bad('仅限本站页面使用', 403, 'forbidden');
  }

  if (path === '/api/health') return json({ ok: true });

  if (path === '/api/background') {
    if (method !== 'GET') return bad('方法不支持', 405);
    // 只给自家页面用：别人拿这个接口当免费随机图服务、或热链我们的壁纸文件都不行
    if (!isOwnSiteRequest(request)) return bad('仅限本站页面使用', 403, 'forbidden');
    // 壁纸兜底路径会向外部图站发请求，限制得比普通只读接口更严
    if (!backgroundLimit(ip).allowed) return bad(TOO_FREQUENT, 429, 'rate_limited');
    return handleBackground(env, request);
  }

  if (path === '/api/favicon') {
    if (method !== 'GET') return bad('方法不支持', 405);
    // 同源图片代理：别让人拿我们的 Worker 当 Google 图标中转站 / 免费图床
    if (!isOwnSiteRequest(request)) return bad('仅限本站页面使用', 403, 'forbidden');
    if (!faviconLimit(ip).allowed) return bad(TOO_FREQUENT, 429, 'rate_limited');
    return handleFavicon(request);
  }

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

  if (path === '/api/weather') return handleWeather(request, env, uid);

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

      // 壁纸本体：同源才放行，挡住外站 <img> 热链。配合 wrangler.toml 的 run_worker_first 才会进 Worker
      if (url.pathname.startsWith('/wallpapers/')) {
        if (!isOwnSiteRequest(request)) {
          return json({ error: '仅限本站页面使用' }, { status: 403 });
        }
        return env.ASSETS.fetch(request);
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
