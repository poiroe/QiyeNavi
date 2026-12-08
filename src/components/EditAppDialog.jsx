import React, { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

const normalizeUrl = (raw) => {
  if (!raw) return '';
  let url = raw.trim();
  if (url.startsWith('//')) return `https:${url}`;
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return url;
};

const EditAppDialog = ({ isOpen, setIsOpen, app, setApps }) => {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');

  useEffect(() => {
    if (app) {
      setUrl(app.url || '');
      setName(app.name || '');
      setIcon(app.icon || '');
    }
  }, [app]);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!app) return;
    const normalizedUrl = normalizeUrl(url);
    setApps((prev) =>
      prev.map((item) =>
        item.id === app.id
          ? { ...item, url: normalizedUrl, name: name || item.name, icon: icon || item.icon }
          : item
      )
    );
    setIsOpen(false);
  };

  if (!app) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && setIsOpen(false)}>
      <DialogContent className="glass-panel edit-app">
        <DialogTitle className="edit-app-title">编辑应用</DialogTitle>
        <form className="edit-app-form" onSubmit={handleSubmit}>
          <label className="edit-app-field">
            <span className="edit-app-label">名称</span>
            <input
              className="glass-input edit-app-input"
              value={name}
              placeholder="显示在图标下方"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="edit-app-field">
            <span className="edit-app-label">网址</span>
            <input
              className="glass-input edit-app-input"
              value={url}
              placeholder="https://example.com"
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <label className="edit-app-field">
            <span className="edit-app-label">图标</span>
            <input
              className="glass-input edit-app-input"
              value={icon}
              placeholder="图标地址，留空自动识别"
              onChange={(event) => setIcon(event.target.value)}
            />
          </label>
          <div className="edit-app-actions">
            <button type="button" className="glass-btn edit-app-btn" onClick={() => setIsOpen(false)}>
              取消
            </button>
            <button type="submit" className="glass-primary edit-app-btn">
              保存
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default EditAppDialog;
