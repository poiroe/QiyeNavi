import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * 全局遮罩：颜色 rgba(0,0,0,.15) + blur(4px)。
 *
 * 用一个打开顺序栈保证「无论同时打开几层弹窗，页面里只有一层遮罩」：
 * 只有栈底（最早打开）的那一层负责渲染 .app-scrim，其余层什么都不画，
 * 也不会因为叠加两层 rgba 而变暗一倍。下层关闭时遮罩自动交给下一层。
 */
const stack = [];
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

const Scrim = ({ active = true }) => {
  const token = useRef(null);
  if (!token.current) token.current = Symbol('scrim');
  const [owner, setOwner] = useState(false);

  useEffect(() => {
    if (!active) return undefined;
    const self = token.current;
    stack.push(self);

    const sync = () => setOwner(stack[0] === self);
    listeners.add(sync);
    notify();
    sync();

    return () => {
      const index = stack.indexOf(self);
      if (index >= 0) stack.splice(index, 1);
      listeners.delete(sync);
      notify();
    };
  }, [active]);

  // active 转 false 后 owner 还停在旧值（cleanup 里是同步摘栈、不等重渲染），
  // 只判 owner 会把遮罩留在页面上 —— 关掉设置面板后整页仍被 blur 糊住就是这个原因
  if (!active || !owner) return null;
  return createPortal(<div className="app-scrim" aria-hidden="true" />, document.body);
};

export default Scrim;
