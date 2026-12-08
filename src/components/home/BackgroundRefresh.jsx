import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

/** 冷却时长：点一次要等这么久才能再点，避免狂点把接口打爆 */
export const REFRESH_COOLDOWN_MS = 5000;

const RING_R = 18.2;
const RING_LEN = 2 * Math.PI * RING_R;

/**
 * 右上角「换一张壁纸」按钮。
 *
 * - 点击后立刻进入冷却：外圈一圈进度环随时间排空，环没走完之前按钮不可点
 * - 取图期间图标缓慢自转，给一点「正在换」的反馈
 * - 冷却终点记的是时间戳，另有定时器兜底，切后台回来也能正确结束
 */
const BackgroundRefresh = ({ onRefresh, refreshing = false, disabled = false, hint }) => {
  const [until, setUntil] = useState(0);
  const [progress, setProgress] = useState(0); // 0 → 1，冷却进度

  useEffect(() => {
    if (!until) return undefined;

    let frame = 0;
    const tick = () => {
      const left = until - Date.now();
      if (left <= 0) {
        setUntil(0);
        setProgress(0);
        return;
      }
      setProgress(1 - left / REFRESH_COOLDOWN_MS);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    // 定时器兜底：标签页切后台时 rAF 会停，靠它把冷却结束掉
    const timer = window.setTimeout(() => {
      setUntil(0);
      setProgress(0);
    }, REFRESH_COOLDOWN_MS + 60);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [until]);

  const cooling = until > 0;

  const handleClick = useCallback(() => {
    if (disabled || cooling) return;
    setProgress(0);
    setUntil(Date.now() + REFRESH_COOLDOWN_MS);
    onRefresh?.();
  }, [cooling, disabled, onRefresh]);

  return (
    <button
      type="button"
      className="home-icon-btn bg-refresh-btn"
      onClick={handleClick}
      disabled={disabled || cooling}
      data-cooling={cooling ? 'true' : undefined}
      aria-label={cooling ? '刷新背景（冷却中）' : '刷新背景'}
      title={hint || (cooling ? '冷却中，稍等一下' : '换一张壁纸')}
    >
      <RefreshCw
        size={18}
        className={refreshing ? 'bg-refresh-icon is-spinning' : 'bg-refresh-icon'}
      />
      {cooling ? (
        <svg className="bg-refresh-ring" viewBox="0 0 40 40" aria-hidden="true">
          <circle
            cx="20"
            cy="20"
            r={RING_R}
            className="bg-refresh-ring-fill"
            strokeDasharray={RING_LEN}
            strokeDashoffset={RING_LEN * progress}
          />
        </svg>
      ) : null}
    </button>
  );
};

export default BackgroundRefresh;
