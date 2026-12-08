import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '@/lib/api';
import { normalizeState, createDefaultState } from '@/lib/defaultState';

const CACHE_KEY = 'nav:state:v2';
const SAVE_DEBOUNCE = 1000; // 拖动 / 调整布局等频繁操作：停止 1 秒后再保存

const UserStateContext = createContext(null);

const readCache = (userId) => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.userId !== userId || !parsed.data) return null;
    return parsed.data;
  } catch {
    return null;
  }
};

const writeCache = (userId, data) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ userId, data, savedAt: Date.now() }));
  } catch {
    /* 容忍配额不足 */
  }
};

export const clearStateCache = () => {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore */
  }
};

export const UserStateProvider = ({ userId, onUnauthorized, children }) => {
  const [data, setData] = useState(() => {
    const cached = readCache(userId);
    return cached ? normalizeState(cached) : createDefaultState();
  });
  const [ready, setReady] = useState(() => Boolean(readCache(userId)));
  const [saveStatus, setSaveStatus] = useState('idle'); // idle | saving | saved | error
  const timerRef = useRef(null);
  const latestRef = useRef(data);
  const dirtyRef = useRef(false);
  const retryRef = useRef(0);

  latestRef.current = data;

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      if (readCache(userId)) {
        // 本地已有缓存：命中直接使用，不再请求 /api/state
        setReady(true);
        return;
      }
      try {
        const payload = await api.getState();
        if (cancelled) return;
        if (payload?.data) {
          const next = normalizeState(payload.data);
          setData(next);
          writeCache(userId, next);
        } else {
          const fresh = createDefaultState();
          setData(fresh);
          // 先把默认值写进本地缓存，第二次打开就不再请求 /api/state
          writeCache(userId, fresh);
          dirtyRef.current = true;
        }
      } catch (error) {
        if (error?.status === 401) {
          onUnauthorized?.();
          return;
        }
        // 网络异常时先用默认值，保证页面可用
        const fresh = createDefaultState();
        setData(fresh);
      } finally {
        if (!cancelled) setReady(true);
      }
    };

    bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    setSaveStatus('saving');
    try {
      await api.saveState(latestRef.current);
      setSaveStatus('saved');
      writeCache(userId, latestRef.current);
      retryRef.current = 0;
    } catch (error) {
      if (error?.status === 401) {
        onUnauthorized?.();
        return;
      }
      dirtyRef.current = true;
      // 服务端对写入有最小间隔：被 429 挡掉的这次改动要补发，不能只标 error 就丢掉
      if (error?.status === 429 && retryRef.current < 2) {
        retryRef.current += 1;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          flush();
        }, 1200);
        return;
      }
      setSaveStatus('error');
    }
  }, [userId, onUnauthorized]);

  const update = useCallback(
    (patch) => {
      setData((prev) => {
        const raw = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
        const next = normalizeState(raw);
        latestRef.current = next;
        writeCache(userId, next);
        return next;
      });
      dirtyRef.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        flush();
      }, SAVE_DEBOUNCE);
    },
    [flush, userId]
  );

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (dirtyRef.current) {
        // 卸载时尽力保存一次（例如退出登录前）
        api.saveState(latestRef.current).catch(() => {});
      }
    },
    []
  );

  const value = useMemo(
    () => ({ data, ready, saveStatus, update, flush, userId }),
    [data, ready, saveStatus, update, flush, userId]
  );

  return <UserStateContext.Provider value={value}>{children}</UserStateContext.Provider>;
};

export const useUserState = () => {
  const context = useContext(UserStateContext);
  if (!context) throw new Error('useUserState 必须在 UserStateProvider 内使用');
  return context;
};
