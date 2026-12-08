import React, { useState, useEffect } from 'react';
import { computeAppLetter } from '@/lib/utils';
import { useIcon } from '@/lib/iconCache';

const PALETTE = [
  ['#5B8DEF', '#3A6BD6'],
  ['#34C759', '#1F9E4C'],
  ['#FF9F0A', '#E07D00'],
  ['#FF6B6B', '#D94A4A'],
  ['#AF52DE', '#8A3AC0'],
  ['#30B0C7', '#1E8CA0'],
  ['#F2A03D', '#CE7E1F'],
  ['#7D7D8A', '#5C5C68'],
];

const hashOf = (text) => {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 1000;
  return hash;
};

/**
 * 图标渲染：优先使用图片（不放大，避免小图标糊掉），
 * 没有可用图标时用名称首字生成文字图标。
 */
const IconGlyph = ({ app, size = 52, radius, className = '', style }) => {
  const icon = useIcon(app);
  const [failed, setFailed] = useState(false);
  const letter = computeAppLetter(app);
  const rounded = radius ?? Math.max(10, Math.round(size * 0.26));

  useEffect(() => {
    setFailed(false);
  }, [icon.value, app?.id, app?.url]);

  const showImage = icon.type === 'url' && icon.value && !failed;
  const [from, to] = PALETTE[hashOf(app?.name || app?.url || 'a') % PALETTE.length];

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: rounded,
        background: showImage ? 'transparent' : `linear-gradient(145deg, ${from}, ${to})`,
        boxShadow: showImage ? 'none' : '0 6px 16px rgba(15,30,50,0.16)',
        ...style,
      }}
    >
      {showImage ? (
        <img
          src={icon.value}
          alt=""
          draggable="false"
          referrerPolicy={icon.value.startsWith('/') ? undefined : 'no-referrer'}
          onError={() => setFailed(true)}
          style={{
            maxWidth: '100%',
            maxHeight: '100%',
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
          }}
        />
      ) : (
        <span
          className="font-semibold select-none"
          style={{ color: '#fff', fontSize: Math.round(size * 0.4), lineHeight: 1 }}
        >
          {letter}
        </span>
      )}
    </div>
  );
};

export default IconGlyph;
