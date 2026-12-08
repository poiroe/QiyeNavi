import { createRateLimiter, fetchWithTimeout, json } from './util.js';

const GEO_CACHE_TTL = 7 * 86400;
const WEATHER_TTL = 3 * 3600; // 天气按位置缓存 3 小时（KV 与回源缓存保持一致）

/**
 * 每个用户每分钟最多 10 次。缓存命中不写 KV，但「换一个没查过的城市名」会触发
 * geocode 回源 + 一次 KV 写，所以限流必须在解析城市之前。
 */
const weatherLimit = createRateLimiter({ limit: 10, window: 60 });

const FALLBACK = { latitude: 39.9042, longitude: 116.4074, name: '北京' };

const round = (n) => Math.round(Number(n) * 100) / 100;

async function geocode(env, city) {
  const key = `geo:${city.toLowerCase()}`;
  const cached = await env.NAV_KV.get(key, 'json');
  if (cached) return cached;

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', city);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', 'zh');
  url.searchParams.set('format', 'json');

  let res;
  try {
    res = await fetchWithTimeout(url.toString(), { cf: { cacheTtl: 86400 } }, 5000);
  } catch {
    return null; // 上游挂起或网络异常：直接当作没查到，不让请求一直挂着
  }
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const hit = data?.results?.[0];
  if (!hit) return null;

  const latitude = Number(hit.latitude);
  const longitude = Number(hit.longitude);
  // 坐标异常会让缓存键变成 wx:NaN:NaN，之后每次都 miss → 每次回源 + 每次写 KV
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const place = {
    latitude,
    longitude,
    name: String(hit.name || city).slice(0, 40),
  };
  await env.NAV_KV.put(key, JSON.stringify(place), { expirationTtl: GEO_CACHE_TTL });
  return place;
}

/**
 * 天气：默认使用 request.cf 的经纬度/城市；设置里填了城市则走 Open-Meteo Geocoding。
 * 结果按位置缓存 3 小时（KV），回源缓存同步设为 3 小时。
 */
export async function handleWeather(request, env, uid) {
  if (!weatherLimit(uid || request.headers.get('cf-connecting-ip') || 'unknown').allowed) {
    return json({ error: '刷新太频繁，请稍后再试' }, { status: 429 });
  }

  const url = new URL(request.url);
  const city = (url.searchParams.get('city') || '').trim().slice(0, 40);

  let place = null;
  if (city) {
    place = await geocode(env, city);
    if (!place) return json({ error: '未找到该城市，请换个名字试试' }, { status: 404 });
  } else {
    const cf = request.cf || {};
    const lat = cf.latitude != null ? Number(cf.latitude) : NaN;
    const lon = cf.longitude != null ? Number(cf.longitude) : NaN;
    // 非法坐标会污染缓存键，导致每次都 miss，必须回落到固定位置
    place =
      Number.isFinite(lat) && Number.isFinite(lon)
        ? { latitude: lat, longitude: lon, name: String(cf.city || cf.region || '').slice(0, 40) }
        : FALLBACK;
  }

  const cacheKey = `wx:${round(place.latitude)}:${round(place.longitude)}`;
  const cached = await env.NAV_KV.get(cacheKey, 'json');
  if (cached) return json(cached, { headers: { 'cache-control': 'no-store' } });

  const forecastUrl = new URL('https://api.open-meteo.com/v1/forecast');
  forecastUrl.searchParams.set('latitude', String(place.latitude));
  forecastUrl.searchParams.set('longitude', String(place.longitude));
  forecastUrl.searchParams.set('current', 'temperature_2m,weather_code,is_day');
  forecastUrl.searchParams.set('timezone', 'auto');

  let res;
  try {
    res = await fetchWithTimeout(forecastUrl.toString(), { cf: { cacheTtl: WEATHER_TTL } }, 5000);
  } catch {
    return json({ error: '天气服务暂时不可用' }, { status: 502 });
  }
  if (!res.ok) return json({ error: '天气服务暂时不可用' }, { status: 502 });

  const data = await res.json().catch(() => null);
  const current = data?.current || {};
  const payload = {
    city: place.name || city || '',
    latitude: round(place.latitude),
    longitude: round(place.longitude),
    temperature: Math.round(Number(current.temperature_2m ?? 0)),
    code: Number(current.weather_code ?? 0),
    isDay: current.is_day !== 0,
    updatedAt: Date.now(),
  };

  await env.NAV_KV.put(cacheKey, JSON.stringify(payload), { expirationTtl: WEATHER_TTL });
  return json(payload);
}

const BG_POOL_KEY = 'bg:pool:v2';
const BG_POOL_TTL = 7 * 86400;

/** 原版使用的二次元随机图接口：请求会 302 到具体图片，每次都不一样 */
const ANIME_API = 'https://imgapi.xl0408.top/index.php';

/**
 * 每张背景的实测平均亮度（0-255），用于前端决定时钟/文字用深色还是浅色。
 * 数值来自 seed 固定的同一张图，色调不会随请求变化。
 */
const BG_LUMA = [
  129, 134, 131, 94, 53, 104, 64, 122, 141, 68, 132, 137, 151, 166, 140, 145, 133, 121,
  117, 157, 73, 139, 135, 203, 98, 145, 143, 157, 100, 66, 94, 115, 180, 132, 219, 94,
];

/** 照片池：固定 seed，亮度可预知，作为二次元接口失败时的兜底 */
async function photoPool(env) {
  const cached = await env.NAV_KV.get(BG_POOL_KEY, 'json');
  if (cached && Array.isArray(cached.items) && cached.items.length) return cached.items;

  const items = BG_LUMA.map((luma, index) => ({
    url: `https://picsum.photos/seed/navinocode-${index + 1}/1920/1080`,
    tone: luma < 115 ? 'dark' : 'light',
  }));

  await env.NAV_KV.put(BG_POOL_KEY, JSON.stringify({ items, updatedAt: Date.now() }), {
    expirationTtl: BG_POOL_TTL,
  });
  return items;
}

const BG_LOCAL_KEY = 'bg:local:list';
const BG_LOCAL_TTL = 86400;

/** 本地壁纸清单：public/wallpapers/index.json 的文件名列表，模块内先缓存，KV 兜底跨实例 */
let localList = null;

async function localWallpapers(env, request) {
  if (localList && localList.length) return localList;

  const cached = await env.NAV_KV.get(BG_LOCAL_KEY, 'json');
  if (cached && Array.isArray(cached.items) && cached.items.length) {
    localList = cached.items;
    return localList;
  }

  try {
    const res = await env.ASSETS.fetch(new URL('/wallpapers/index.json', request.url));
    if (res.ok) {
      const table = await res.json();
      const names = Object.keys(table || {}).filter((name) =>
        /\.(webp|jpe?g|png|avif)$/i.test(name)
      );
      if (names.length) {
        localList = names;
        await env.NAV_KV.put(BG_LOCAL_KEY, JSON.stringify({ items: names }), {
          expirationTtl: BG_LOCAL_TTL,
        });
        return localList;
      }
    }
  } catch {
    /* 资源里还没有 index.json，走下面的回退 */
  }
  return [];
}

/**
 * 背景图：
 * 1. 优先从本地壁纸库（public/wallpapers + index.json）随机抽一张，tone 记为 auto，
 *    时间区的黑/白字由前端按 index.json 的亮度网格实测决定。
 * 2. 本地库为空时回退原版二次元随机接口，跟随 302 拿到真实图片地址（前端才能"保存背景"）。
 * 3. 都拿不到时用固定 seed 照片池（亮度已知，tone 为 dark / light）。
 */
export async function handleBackground(env, request) {
  const local = await localWallpapers(env, request);
  if (local.length) {
    const name = local[Math.floor(Math.random() * local.length)];
    return json(
      { items: [{ url: `/wallpapers/${encodeURIComponent(name)}`, tone: 'auto' }], source: 'wallpapers' },
      { headers: { 'cache-control': 'no-store' } }
    );
  }

  try {
    // 这个第三方图站偶尔会挂住；3 秒拿不到就走照片池，别让请求一直占着并发
    const res = await fetchWithTimeout(ANIME_API, { redirect: 'manual', cf: { cacheTtl: 0 } }, 3000);
    const location = res.headers.get('location');
    if (location) {
      const resolved = new URL(location, ANIME_API);
      if (/^https?:$/.test(resolved.protocol)) {
        return json(
          { items: [{ url: resolved.toString(), tone: 'auto' }], source: 'anime' },
          { headers: { 'cache-control': 'no-store' } }
        );
      }
    }
  } catch {
    /* 超时 / 网络异常 / 非法跳转地址：统一走下面的兜底 */
  }

  const items = await photoPool(env);
  return json({ items, source: 'photos' }, { headers: { 'cache-control': 'no-store' } });
}
