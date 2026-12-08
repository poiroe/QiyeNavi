import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { BG_FALLBACK, useBackgroundUrl } from '@/components/home/useBackground';
import BackgroundFade from '@/components/home/BackgroundFade';

const formatTime = (date) =>
  date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

const LoginPage = ({ onAuthenticated }) => {
  const [mode, setMode] = useState('login');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [errorKey, setErrorKey] = useState(0);
  const [now, setNow] = useState(new Date());
  const background = useBackgroundUrl('');

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000 * 20);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setError('');
  }, [mode]);

  const fail = (message) => {
    setError(message);
    setErrorKey((key) => key + 1);
  };

  const submit = async (event) => {
    event.preventDefault();
    if (loading) return;

    const pwd = password.trim();
    if (!pwd) return fail('请输入密码');
    if (mode === 'login' && pwd.length < 6) return fail('密码至少 6 位');
    if (mode === 'register') {
      if (!code.trim()) return fail('请输入邀请码');
      if (pwd.length < 6) return fail('密码至少 6 位');
      if (pwd !== confirm.trim()) return fail('两次输入的密码不一致');
    }

    setLoading(true);
    setError('');
    try {
      const result =
        mode === 'login'
          ? await api.login(pwd)
          : await api.register(code.trim().toUpperCase(), pwd);
      onAuthenticated(result.userId);
    } catch (err) {
      fail(err.message || '操作失败，请稍后再试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page" data-tone={background.tone}>
      <BackgroundFade className="auth-background" url={background.url} fallback={BG_FALLBACK} />
      <div className="auth-background-soft" />

      <div className="auth-clock">
        <div className="clock-time">{formatTime(now)}</div>
        <div className="clock-meta">
          <span className="clock-date">
            {now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}
          </span>
        </div>
      </div>

      <form className="auth-card glass-panel" onSubmit={submit}>
        <h1 className="auth-title">{mode === 'login' ? '登录' : '注册'}</h1>

        {mode === 'register' ? (
          <label className="auth-field">
            <input
              className="glass-input auth-input"
              placeholder="邀请码"
              value={code}
              autoCapitalize="characters"
              autoComplete="off"
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
        ) : null}

        <label className="auth-field">
          <input
            className={`glass-input auth-input ${error ? 'is-error' : ''}`}
            type={visible ? 'text' : 'password'}
            placeholder="密码"
            value={password}
            autoFocus
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            className="auth-eye"
            aria-label={visible ? '隐藏密码' : '显示密码'}
            onClick={() => setVisible((value) => !value)}
          >
            {visible ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </label>

        {mode === 'register' ? (
          <label className="auth-field">
            <input
              className="glass-input auth-input"
              type={visible ? 'text' : 'password'}
              placeholder="确认密码"
              value={confirm}
              autoComplete="new-password"
              onChange={(event) => setConfirm(event.target.value)}
            />
          </label>
        ) : null}

        {error ? (
          <p className="auth-error" key={errorKey}>
            {error}
          </p>
        ) : null}

        <button type="submit" className="glass-primary auth-submit" disabled={loading}>
          {loading ? <Loader2 size={17} className="auth-spinner" /> : null}
          {loading ? '处理中…' : mode === 'login' ? '登录' : '注册'}
        </button>

        <button
          type="button"
          className="auth-switch"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setError('');
            setPassword('');
            setConfirm('');
          }}
        >
          {mode === 'login' ? '用邀请码注册' : '返回登录'}
        </button>
      </form>
    </div>
  );
};

export default LoginPage;
