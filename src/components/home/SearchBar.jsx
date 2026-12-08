import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { recordUsageEvent } from '@/lib/usageEvents';

const HISTORY_KEY = 'searchHistory';
const SEARCH_ENGINES = [
  { id: 'google', name: 'Google', iconSrc: '/svgs/google.svg', fallback: 'G', color: '#4285F4' },
  { id: 'bing', name: 'Bing', iconSrc: '/svgs/bing.svg', fallback: 'B', color: '#008373' },
  { id: 'baidu', name: '百度', iconSrc: '/svgs/baidu.svg', fallback: '百', color: '#2932E1' },
  { id: 'duckduckgo', name: 'DuckDuckGo', iconSrc: '/svgs/duckduckgo.svg', fallback: 'D', color: '#DE5833' },
];

const URLS = {
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  baidu: (q) => `https://www.baidu.com/s?wd=${encodeURIComponent(q)}`,
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
};

const renderIcon = (engine, src, textClass) =>
  engine?.iconSrc ? (
    <img src={src} alt="" className="h-full w-full" draggable="false" />
  ) : (
    <span className={`font-bold ${textClass}`} style={{ color: engine?.color || '#4285F4' }}>
      {engine?.fallback || 'G'}
    </span>
  );

const SearchBar = ({ engine, onEngineChange, onEngage, onRelease }) => {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [history, setHistory] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
    } catch {
      return [];
    }
  });
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);

  const inputRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const jsonpCleanupRef = useRef(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.code !== 'Space') return;
      const tag = document.activeElement?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault();
        inputRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const query = value.trim();
  const historyMatches = query
    ? history.filter((item) => item.toLowerCase().includes(query.toLowerCase())).slice(0, 5)
    : [];

  const merged = (() => {
    const seen = new Set();
    const list = [];
    for (const item of historyMatches) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ value: item, source: 'history' });
    }
    for (const item of suggestions) {
      if (typeof item !== 'string') continue;
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ value: item, source: 'bing' });
    }
    return list.slice(0, 8);
  })();

  useEffect(() => {
    if (!focused || !query) {
      setSuggestions([]);
      setLoading(false);
      setActiveIndex(-1);
      if (jsonpCleanupRef.current) {
        jsonpCleanupRef.current();
        jsonpCleanupRef.current = null;
      }
      return undefined;
    }

    setLoading(true);
    const requestId = ++requestIdRef.current;
    const timer = setTimeout(() => {
      const callbackName = `__nav_suggest_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
      const script = document.createElement('script');
      let settled = false;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        try {
          delete window[callbackName];
        } catch {
          window[callbackName] = undefined;
        }
        script.remove();
        if (jsonpCleanupRef.current === cleanup) jsonpCleanupRef.current = null;
      };

      const timeoutId = setTimeout(() => {
        cleanup();
        if (requestId === requestIdRef.current) {
          setSuggestions([]);
          setLoading(false);
        }
      }, 4000);

      window[callbackName] = (data) => {
        cleanup();
        if (requestId !== requestIdRef.current) return;
        const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
        setSuggestions(list.slice(0, 8));
        setLoading(false);
      };

      script.src = `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}&callback=${encodeURIComponent(callbackName)}`;
      script.async = true;
      script.onerror = () => {
        cleanup();
        if (requestId === requestIdRef.current) setLoading(false);
      };
      document.body.appendChild(script);
      jsonpCleanupRef.current = cleanup;
    }, 220);

    return () => {
      clearTimeout(timer);
      if (jsonpCleanupRef.current) {
        jsonpCleanupRef.current();
        jsonpCleanupRef.current = null;
      }
    };
  }, [query, focused]);

  const submit = (raw) => {
    const text = (raw ?? value).trim();
    if (!text) return;
    recordUsageEvent('search');
    const next = [text, ...history.filter((item) => item !== text)].slice(0, 30);
    setHistory(next);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    if (/^https?:\/\//i.test(text)) {
      window.open(text, '_blank');
    } else {
      window.open((URLS[engine] || URLS.bing)(text), '_blank');
    }
    setValue('');
    setFocused(false);
    setMenuOpen(false);
    setActiveIndex(-1);
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const activeEngine = SEARCH_ENGINES.find((item) => item.id === engine) || SEARCH_ENGINES[1];
  const showPanel = focused && query && (merged.length > 0 || loading);

  return (
    <form
      className="search-bar"
      /* 输入框在挂载时就会自动聚焦，所以「进入搜索」用指针按下/开始打字来判断，
         而不是 focus 事件——否则页面一打开壁纸就已经推近了 */
      onPointerDown={() => onEngage?.()}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="search-field">
        <Popover
          open={menuOpen}
          onOpenChange={(open) => {
            setMenuOpen(open);
            if (!open) requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
          }}
        >
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              tabIndex={-1}
              className="search-icon-btn"
              onMouseDown={(event) => event.preventDefault()}
              aria-label="选择搜索引擎"
            >
              <span className="search-engine-icon">
                {renderIcon(activeEngine, activeEngine.iconSrc, 'text-sm')}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={10}
            className="glass-panel search-engine-menu"
            onOpenAutoFocus={(event) => event.preventDefault()}
          >
            {SEARCH_ENGINES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`search-engine-option ${item.id === engine ? 'is-active' : ''}`}
                onClick={() => {
                  onEngineChange(item.id);
                  setMenuOpen(false);
                  inputRef.current?.focus({ preventScroll: true });
                }}
              >
                <span className="search-engine-icon search-engine-icon-sm">
                  {renderIcon(item, item.iconSrc, 'text-xs')}
                </span>
                <span>{item.name}</span>
                {item.id === engine ? <span className="search-engine-check" /> : null}
              </button>
            ))}
          </PopoverContent>
        </Popover>

        <input
          ref={inputRef}
          className="glass-input search-input main-search-input"
          type="text"
          placeholder="搜索或输入网址…"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setActiveIndex(-1);
          }}
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            const next = event.relatedTarget;
            // 焦点落到搜索建议、引擎按钮或引擎菜单里都不算离开（菜单是 portal 出去的，单独判断）
            const insideMenu = typeof next?.closest === 'function' && next.closest('.search-engine-menu');
            if (next && (panelRef.current?.contains(next) || triggerRef.current?.contains(next) || insideMenu)) {
              return;
            }
            setFocused(false);
            setMenuOpen(false);
            // 真正离开搜索栏（点到别处 / Esc / 窗口失焦）才让壁纸回位
            onRelease?.();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setActiveIndex(-1);
              setFocused(false);
              inputRef.current?.blur();
              return;
            }
            // 直接开始打字也算"进入搜索"
            onEngage?.();
            if (event.key === 'ArrowDown' && merged.length) {
              event.preventDefault();
              setActiveIndex((prev) => (prev + 1 >= merged.length ? 0 : prev + 1));
              return;
            }
            if (event.key === 'ArrowUp' && merged.length) {
              event.preventDefault();
              setActiveIndex((prev) => (prev - 1 < 0 ? merged.length - 1 : prev - 1));
              return;
            }
            if (event.key === 'Enter' && activeIndex >= 0 && merged[activeIndex]) {
              event.preventDefault();
              submit(merged[activeIndex].value);
            }
          }}
        />

        <button
          type="submit"
          tabIndex={-1}
          className="search-icon-btn search-submit"
          onMouseDown={(event) => event.preventDefault()}
          aria-label="搜索"
        >
          <Search size={19} strokeWidth={2.2} />
        </button>
      </div>

      {showPanel ? (
        <div ref={panelRef} className="search-suggest glass-panel">
          {loading && !merged.length ? <div className="search-suggest-empty">正在获取搜索建议…</div> : null}
          {merged.map((item, index) => (
            <button
              key={`${item.source}-${item.value}`}
              type="button"
              className={`search-suggest-item ${index === activeIndex ? 'is-active' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => submit(item.value)}
            >
              <span className="search-suggest-text">{item.value}</span>
              <span className="search-suggest-tag">{item.source === 'history' ? '历史' : 'Bing'}</span>
            </button>
          ))}
        </div>
      ) : null}
    </form>
  );
};

export default SearchBar;
