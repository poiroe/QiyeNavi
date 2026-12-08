import React, { useEffect, useState } from 'react';
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from 'lucide-react';
import { api } from '@/lib/api';

const CACHE_KEY = 'nav:weather:v1';
const TTL = 30 * 60 * 1000; // 与 Worker 端缓存一致：30 分钟

const readCache = (city) => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.city !== city) return null;
    if (Date.now() - parsed.at > TTL) return null;
    return parsed.data;
  } catch {
    return null;
  }
};

const writeCache = (city, data) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ city, data, at: Date.now() }));
  } catch {
    /* ignore */
  }
};

export const useWeather = ({ enabled, city }) => {
  const [data, setData] = useState(() => readCache(city));

  useEffect(() => {
    if (!enabled) return undefined;
    const cached = readCache(city);
    setData(cached);
    if (cached) return undefined;

    let cancelled = false;
    api
      .weather(city)
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        writeCache(city, payload);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, city]);

  return data;
};

const WeatherIcon = ({ code }) => {
  const props = { size: 15, strokeWidth: 2 };
  if (code === 0) return <Sun {...props} />;
  if (code <= 3) return <CloudSun {...props} />;
  if (code === 45 || code === 48) return <CloudFog {...props} />;
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return <CloudRain {...props} />;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return <CloudSnow {...props} />;
  if (code >= 95) return <CloudLightning {...props} />;
  return <Cloud {...props} />;
};

const formatTime = (date) =>
  date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

// 日期与星期分开取，中间留一个空格：「12月8日 星期二」
const formatDate = (date) => {
  const day = date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
  const weekday = date.toLocaleDateString('zh-CN', { weekday: 'long' });
  return `${day} ${weekday}`;
};

const WeatherBand = ({ showDate, showWeather, city, style }) => {
  const [now, setNow] = useState(() => new Date());
  const weather = useWeather({ enabled: showWeather, city });

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000 * 20);
    return () => clearInterval(timer);
  }, []);

  const metaVisible = showDate || showWeather;

  return (
    <div className="clock-band" style={style}>
      <div className="clock-time">{formatTime(now)}</div>
      {metaVisible ? (
        <div className="clock-meta">
          {showDate ? <span className="clock-date">{formatDate(now)}</span> : null}
          {showWeather ? (
            <span className="clock-weather">
              {weather ? (
                <>
                  <WeatherIcon code={weather.code} />
                  <span>{weather.temperature}°</span>
                  {weather.city ? <span className="clock-weather-city">{weather.city}</span> : null}
                </>
              ) : (
                <span className="clock-weather-city">天气加载中…</span>
              )}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

export default WeatherBand;
