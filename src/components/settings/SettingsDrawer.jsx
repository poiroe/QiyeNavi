import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Github, Star } from 'lucide-react';
import { toast } from 'sonner';
import { useGitHubStars } from '@/components/useGitHubStars';
import Scrim from '@/components/ui/Scrim';

const Switch = ({ checked, onChange, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    className="glass-switch"
    data-on={checked ? 'true' : 'false'}
    onClick={() => onChange(!checked)}
  >
    <span />
  </button>
);

const Row = ({ title, hint, children, disabled = false }) => (
  <div className={`setting-row ${disabled ? 'is-disabled' : ''}`}>
    <div className="setting-row-label">
      <span>{title}</span>
      {hint ? <span className="setting-hint">{hint}</span> : null}
    </div>
    <div className="setting-row-control">{children}</div>
  </div>
);

const ColorRow = ({ title, value, fallback, onChange }) => (
  <Row title={title} hint={value ? undefined : '跟随壁纸'}>
    <div className="color-control">
      <label className="color-swatch" title={title}>
        <span
          className="color-swatch-dot"
          data-auto={value ? 'false' : 'true'}
          style={value ? { background: value } : undefined}
        />
        <input
          type="color"
          value={value || fallback}
          aria-label={title}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {value ? (
        <button type="button" className="color-auto" onClick={() => onChange('')}>
          自动
        </button>
      ) : null}
    </div>
  </Row>
);

const RangeRow = ({ title, value, onChange, min = 0, max = 100, suffix = '%' }) => (
  <Row title={title}>
    <div className="range-control">
      <input
        type="range"
        className="glass-range"
        min={min}
        max={max}
        step="1"
        value={value}
        aria-label={title}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="range-value">
        {value}
        {suffix}
      </span>
    </div>
  </Row>
);

/** 一项文字样式 = 颜色 / 透明度 / 阴影三行，每行一个控制 */
const TextStyleGroup = ({ title, style, onChange }) => (
  <section className="settings-group">
    <h3>{title}</h3>
    <ColorRow
      title="颜色"
      value={style.color}
      fallback="#1c1c1e"
      onChange={(value) => onChange({ color: value })}
    />
    <RangeRow
      title="透明度"
      value={style.opacity}
      onChange={(value) => onChange({ opacity: value })}
    />
    <RangeRow title="阴影" value={style.shadow} onChange={(value) => onChange({ shadow: value })} />
  </section>
);

const SettingsDrawer = ({
  open,
  onClose,
  settings,
  update,
  onEditLayout,
  onResetLayout,
  onSaveBackground,
  onRestoreRandom,
  onClearIcons,
  onLogout,
  backgroundFixed,
}) => {
  const [city, setCity] = useState(settings.weatherCity || '');
  const { stars } = useGitHubStars(open);

  useEffect(() => {
    setCity(settings.weatherCity || '');
  }, [settings.weatherCity, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const patchSettings = (patch) => update((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));

  const textStyle = settings.textStyle || {};
  const setTextStyle = (key, patch) =>
    patchSettings({
      textStyle: {
        ...textStyle,
        [key]: { ...(textStyle[key] || {}), ...patch },
      },
    });

  const applyCity = () => {
    const next = city.trim().slice(0, 40);
    if (next === settings.weatherCity) return;
    patchSettings({ weatherCity: next });
    toast(next ? `天气城市已设为 ${next}` : '天气将按 IP 定位');
  };

  // 挂到 body：否则会落在 .home 的层叠上下文里，被全局遮罩（z-40）盖住并一起模糊
  return createPortal(
    <div className={`settings-layer ${open ? 'is-open' : ''}`} aria-hidden={!open}>
      <Scrim active={open} />
      <div className="settings-overlay" onClick={onClose} />
      <aside className="settings-drawer panel-strong" role="dialog" aria-label="设置">
        <header className="settings-header">
          <h2>设置</h2>
          <button type="button" className="settings-close" onClick={onClose} aria-label="关闭设置">
            <X size={18} />
          </button>
        </header>

        <div className="settings-scroll no-scrollbar fade-bottom">
          <section className="settings-group">
            <h3>外观</h3>
            <Row title="滚动方式" hint="主导航图标区">
              <div className="segmented">
                {[
                  { id: 'auto', label: '自动' },
                  { id: 'scroll', label: '纵向滚动' },
                  { id: 'page', label: '分页圆点' },
                ].map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`segmented-item ${settings.scrollMode === option.id ? 'is-active' : ''}`}
                    onClick={() => patchSettings({ scrollMode: option.id })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </Row>
            <Row title="编辑布局" hint="拖动区域位置，靠近中线自动吸附">
              <button type="button" className="glass-btn setting-btn" onClick={onEditLayout}>
                进入编辑
              </button>
            </Row>
            <Row title="恢复默认布局">
              <button type="button" className="glass-btn setting-btn" onClick={onResetLayout}>
                恢复
              </button>
            </Row>
            <Row title="背景" hint={backgroundFixed ? '已固定当前背景' : '每次打开随机更换'}>
              <div className="setting-btn-row">
                <button
                  type="button"
                  className="glass-btn setting-btn"
                  onClick={onSaveBackground}
                  disabled={backgroundFixed}
                >
                  保存背景
                </button>
                <button
                  type="button"
                  className="glass-btn setting-btn"
                  onClick={onRestoreRandom}
                  disabled={!backgroundFixed}
                >
                  恢复随机
                </button>
              </div>
            </Row>
            <Row title="文字浮雕" hint="光从下方来：下沿白色高光 + 上沿暗边，不跟阴影强度缩放">
              <Switch
                label="文字浮雕"
                checked={Boolean(settings.textEmboss)}
                onChange={(value) => patchSettings({ textEmboss: value })}
              />
            </Row>
          </section>

          <TextStyleGroup
            title="时间样式"
            style={textStyle.clock || {}}
            onChange={(patch) => setTextStyle('clock', patch)}
          />

          <TextStyleGroup
            title="日期样式"
            style={textStyle.meta || {}}
            onChange={(patch) => setTextStyle('meta', patch)}
          />

          <TextStyleGroup
            title="天气样式"
            style={textStyle.weather || {}}
            onChange={(patch) => setTextStyle('weather', patch)}
          />

          <section className="settings-group">
            <h3>组件</h3>
            <Row title="日期">
              <Switch
                label="日期"
                checked={settings.showDate}
                onChange={(value) => patchSettings({ showDate: value })}
              />
            </Row>
            <Row title="天气">
              <Switch
                label="天气"
                checked={settings.showWeather}
                onChange={(value) => patchSettings({ showWeather: value })}
              />
            </Row>
            <Row title="番茄钟">
              <Switch
                label="番茄钟"
                checked={Boolean(settings.components.pomodoro)}
                onChange={(value) =>
                  patchSettings({ components: { ...settings.components, pomodoro: value } })
                }
              />
            </Row>
            <Row title="使用热力图">
              <Switch
                label="使用热力图"
                checked={Boolean(settings.components.heatmap)}
                onChange={(value) =>
                  patchSettings({ components: { ...settings.components, heatmap: value } })
                }
              />
            </Row>
            <Row title="待办事项">
              <Switch
                label="待办事项"
                checked={Boolean(settings.components.todo)}
                onChange={(value) =>
                  patchSettings({ components: { ...settings.components, todo: value } })
                }
              />
            </Row>
          </section>

          <section className="settings-group">
            <h3>天气</h3>
            <Row title="自定义城市" hint="填拼音（如 hangzhou），留空按 IP 定位">
              <input
                className="glass-input setting-input"
                value={city}
                placeholder="例如：hangzhou"
                onChange={(event) => setCity(event.target.value)}
                onBlur={applyCity}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    applyCity();
                    event.currentTarget.blur();
                  }
                }}
              />
            </Row>
          </section>

          <section className="settings-group">
            <h3>数据</h3>
            <Row title="图标缓存" hint="清除本地与云端的图标解析结果">
              <button
                type="button"
                className="glass-btn setting-btn"
                onClick={onClearIcons}
              >
                清除图标缓存
              </button>
            </Row>
          </section>

          <section className="settings-group">
            <h3>账号</h3>
            <Row title="退出登录" hint="数据保留在账号中">
              <button type="button" className="glass-btn setting-btn" onClick={onLogout}>
                退出
              </button>
            </Row>
          </section>

          {/* 页脚：署名 + 上游致谢。Star 为 0 时不显示，避免「刚建的仓库没人用」的观感 */}
          <footer className="settings-about">
            <div className="settings-about-head">
              <span className="settings-about-name">
                <Github size={15} />
                栖页 QiyeNavi
              </span>
              {typeof stars === 'number' && stars > 0 && (
                <span className="settings-stars">
                  <Star size={13} />
                  {stars.toLocaleString()}
                </span>
              )}
            </div>
            <p>一个现代化的导航页面，帮助您快速访问常用网站和应用。</p>
            <p className="settings-about-credit">
              基于{' '}
              <a href="https://github.com/XuYouo/Navinocode" target="_blank" rel="noopener noreferrer">
                Navinocode
              </a>
              （
              <a href="https://github.com/poiroe/QiyeNavi/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">
                MIT
              </a>
              ）二次发布
            </p>
            <div className="settings-about-links">
              <a href="https://github.com/poiroe/QiyeNavi" target="_blank" rel="noopener noreferrer">
                本仓库源码
              </a>
              <span aria-hidden="true">·</span>
              <a href="https://github.com/XuYouo/Navinocode" target="_blank" rel="noopener noreferrer">
                原项目
              </a>
            </div>
          </footer>
        </div>
      </aside>
    </div>,
    document.body
  );
};

export default SettingsDrawer;
