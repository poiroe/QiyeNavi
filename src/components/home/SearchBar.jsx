import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { recordUsageEvent } from '@/lib/usageEvents';

const LEGACY_HISTORY_KEY = 'searchHistory';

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

/**
 * 搜索栏：只做「输入 → 回车 / 点按钮 → 新标签页打开搜索」，外加切换搜索引擎。
 * 没有下拉建议：联网建议依赖的 Bing 接口已不支持浏览器跨域回调，本地搜索历史也不再记录。
 */
const SearchBar = ({ engine, onEngineChange, onEngage, onRelease }) => {
  const [value, setValue] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const inputRef = useRef(null);
  const triggerRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    // 旧版本会把搜索词存进 localStorage，功能去掉后顺手清掉
    try {
      localStorage.removeItem(LEGACY_HISTORY_KEY);
    } catch {
      /* ignore */
    }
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

  const submit = () => {
    const text = value.trim();
    if (!text) return;
    recordUsageEvent('search');
    if (/^https?:\/\//i.test(text)) {
      window.open(text, '_blank');
    } else {
      window.open((URLS[engine] || URLS.bing)(text), '_blank');
    }
    setValue('');
    setMenuOpen(false);
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const activeEngine = SEARCH_ENGINES.find((item) => item.id === engine) || SEARCH_ENGINES[1];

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
          onChange={(event) => setValue(event.target.value)}
          onBlur={(event) => {
            const next = event.relatedTarget;
            // 焦点落到引擎按钮或引擎菜单里都不算离开（菜单是 portal 出去的，单独判断）
            const insideMenu = typeof next?.closest === 'function' && next.closest('.search-engine-menu');
            if (next && (triggerRef.current?.contains(next) || insideMenu)) {
              return;
            }
            setMenuOpen(false);
            // 离开搜索栏（点到别处 / Esc / 窗口失焦）才让壁纸回位
            onRelease?.();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              inputRef.current?.blur();
              return;
            }
            // 直接开始打字也算"进入搜索"
            onEngage?.();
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
    </form>
  );
};

export default SearchBar;
