import { useEffect, useRef, useState } from 'react';

/** 与 home.css 里 .bg-photo 的 opacity 过渡时长保持一致 */
const FADE_MS = 900;

/**
 * 先预加载再挂载：图片没 decode 完之前不进 DOM，避免「空白 → 突然出现」。
 * 用 Image 对象顺带把图塞进浏览器缓存，真正绘制时不会再有二次请求。
 */
const preload = (url) =>
  new Promise((resolve) => {
    if (!url) {
      resolve();
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    const done = () => resolve();
    img.onload = done;
    img.onerror = done; // 加载失败也继续，露出下面的渐变兜底
    img.src = url;
    if (img.complete) done();
  });

/**
 * 背景图淡入层。
 *
 * - 首次出现：渐变兜底 → 图片加载完成后从透明淡入（900ms）
 * - 换壁纸：新图叠在旧图上面淡入，旧图等淡入结束再移除，中途不会闪白
 * - base 层永远渲染渐变兜底，图片层只负责覆盖它
 */
export default function BackgroundFade({ url, className = '', style, fallback }) {
  const seq = useRef(0);
  const [layers, setLayers] = useState([]);

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    let timer = 0;

    if (!url) {
      setLayers([]);
      return undefined;
    }

    preload(url).then(() => {
      if (cancelled) return;

      const id = seq.current + 1;
      seq.current = id;
      // 最多留两层：旧图在下、新图在上，交叉淡入
      setLayers((prev) => [...prev.slice(-1), { id, url, visible: false }]);

      // 先以 opacity:0 入 DOM，隔一帧再打开，过渡才会真正触发
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => {
          if (cancelled) return;
          setLayers((prev) =>
            prev.map((layer) => (layer.id === id ? { ...layer, visible: true } : layer)),
          );
        });
      });

      timer = window.setTimeout(() => {
        if (cancelled) return;
        setLayers((prev) => prev.filter((layer) => layer.id === id));
      }, FADE_MS + 120);
    });

    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [url]);

  return (
    <>
      <div className={className} style={{ ...style, backgroundImage: fallback }} />
      {layers.map((layer) => (
        <div
          key={layer.id}
          className={`${className} bg-photo`}
          data-visible={layer.visible ? 'true' : 'false'}
          style={{ ...style, backgroundImage: `url(${layer.url})` }}
        />
      ))}
    </>
  );
}
