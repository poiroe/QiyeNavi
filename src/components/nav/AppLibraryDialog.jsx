import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronLeft,
  ImageUp,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';

import { api } from '@/lib/api';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import IconGlyph from '@/components/nav/IconGlyph';
import { DOCK_LIMIT, createAppId, mergeZones, zoneApps } from '@/lib/defaultState';
import { domainOfUrl, primeIcon, refreshIcon } from '@/lib/iconCache';

const ICON_LETTER = 'letter';
const MAX_ICON_BYTES = 1024 * 1024;
const NAME_DEBOUNCE_MS = 600;
const NAME_TIMEOUT_MS = 6000;
const BATCH_GAP_MS = 300;
const BATCH_LIMIT = 50;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeUrl = (raw) => {
  if (!raw) return '';
  let url = raw.trim();
  if (url.startsWith('//')) return `https:${url}`;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url;
};

const isIconUrl = (icon) =>
  typeof icon === 'string' &&
  (/^https?:\/\//i.test(icon) || icon.startsWith('data:') || icon.startsWith('/'));

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

const isValidUrl = (raw) => {
  const url = normalizeUrl(raw);
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) && parsed.hostname.includes('.');
  } catch {
    return false;
  }
};

/** 名称是否还是「域名」（没被人工或接口改成真名字） */
const isDomainName = (name, rawUrl) => {
  const trimmed = String(name || '').trim().toLowerCase();
  if (!trimmed) return false;
  let rawHost = '';
  try {
    rawHost = new URL(normalizeUrl(rawUrl)).hostname.toLowerCase();
  } catch {
    rawHost = '';
  }
  const stripped = domainOfUrl(normalizeUrl(rawUrl));
  return Boolean(stripped) && (trimmed === stripped || trimmed === rawHost);
};

const emptyDraft = () => ({ id: null, name: '', url: '', icon: '' });

const AppLibraryDialog = ({ open, onClose, apps, update, initialApp = null, startIn = 'list' }) => {
  // list | edit | add
  const [mode, setMode] = useState('list');
  const [draft, setDraft] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [nameLoading, setNameLoading] = useState(false);
  const [nameNotice, setNameNotice] = useState('');
  // 名称是不是接口填的：是的话换网址可以重新覆盖，手填过就不再动
  const [nameAuto, setNameAuto] = useState(false);
  const [batch, setBatch] = useState(null);

  const fileRef = useRef(null);
  const draftRef = useRef(draft);
  const touchedRef = useRef(false);
  const inflightRef = useRef('');
  const abortRef = useRef(null);
  const metaCacheRef = useRef(new Map());
  const batchStopRef = useRef(false);

  const navApps = zoneApps(apps, 'nav');
  const dockApps = zoneApps(apps, 'dock');
  const dockFull = dockApps.length >= DOCK_LIMIT;

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    if (!open) {
      batchStopRef.current = true;
      setBatch(null);
      return;
    }
    setConfirmId(null);
    setNameLoading(false);
    setNameNotice('');
    setNameAuto(false);
    touchedRef.current = false;
    inflightRef.current = '';
    abortRef.current?.abort();
    abortRef.current = null;
    batchStopRef.current = false;
    setBatch(null);

    if (initialApp) {
      setDraft({
        id: initialApp.id,
        name: initialApp.name || '',
        url: initialApp.url || '',
        icon: initialApp.icon || '',
      });
      setMode('edit');
    } else if (startIn === 'add') {
      setDraft(emptyDraft());
      setMode('add');
    } else {
      setDraft(null);
      setMode('list');
    }
  }, [open, initialApp, startIn]);

  const editing = mode !== 'list';

  // 网址输入停顿 450ms 后再当预览地址，避免每敲一个字母就去解析一次图标
  useEffect(() => {
    if (!editing) return undefined;
    const timer = setTimeout(() => setPreviewUrl(draft?.url || ''), 450);
    return () => clearTimeout(timer);
  }, [editing, draft?.url]);

  useEffect(() => {
    setAdvancedOpen(false);
  }, [mode, draft?.id]);

  /** 取站点元信息：同网址不重复请求、换网址取消上一次、6 秒兜底超时 */
  const runSiteMeta = useCallback(async (rawUrl, { force = false } = {}) => {
    const url = normalizeUrl(rawUrl);
    if (!isValidUrl(url)) return null;

    if (!force) {
      const hit = metaCacheRef.current.get(url);
      if (hit) return hit;
    }
    if (inflightRef.current === url) return null;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    inflightRef.current = url;
    setNameLoading(true);

    const timer = setTimeout(() => controller.abort(), NAME_TIMEOUT_MS);
    try {
      const data = await api.siteMeta(url, controller.signal);
      if (data) metaCacheRef.current.set(url, data);
      return data;
    } catch {
      // 超时 / 断网：交给调用方用域名兜底，不阻塞保存
      return null;
    } finally {
      clearTimeout(timer);
      if (abortRef.current === controller) {
        abortRef.current = null;
        inflightRef.current = '';
        setNameLoading(false);
      }
    }
  }, []);

  /** 把结果写进草稿：用户手填过名称就不覆盖 */
  const applySiteMeta = useCallback((data, rawUrl) => {
    const url = normalizeUrl(rawUrl);
    const domain = domainOfUrl(url) || hostOf(url);
    const realName = data && data.name && data.source !== 'fallback' ? data.name : '';

    if (data?.icon && domain) primeIcon(domain, data.icon);

    if (touchedRef.current) return;
    const current = draftRef.current;
    if (!current) return;

    if (realName) {
      // 名称没变就别再写 state：否则 effect → setDraft → effect 会空转
      if (current.name !== realName) {
        const next = { ...current, name: realName };
        draftRef.current = next;
        setDraft(next);
      }
      setNameAuto(true);
      setNameNotice('');
      return;
    }

    const notice = '没能读到网站名称，可手动修改';
    setNameAuto(!current.name.trim());
    setNameNotice(notice);
    if (!current.name.trim() && domain && current.name !== domain) {
      const next = { ...current, name: domain };
      draftRef.current = next;
      setDraft(next);
    }
  }, []);

  // 网址变化后 600ms 自动取名字（用户改过名称就不动）
  useEffect(() => {
    if (!editing || !draft) return undefined;
    if (touchedRef.current) return undefined;
    if (draft.name.trim() && !nameAuto && !isDomainName(draft.name, draft.url)) return undefined;
    const url = normalizeUrl(draft.url || '');
    if (!isValidUrl(url)) return undefined;

    const timer = setTimeout(() => {
      runSiteMeta(url).then((data) => {
        if (data) applySiteMeta(data, url);
      });
    }, NAME_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // 只盯这几个字段：draft 对象每次补丁都会变，放进来会把定时器无限重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, draft?.url, draft?.name, nameAuto, runSiteMeta, applySiteMeta]);

  // 关掉面板/切页时停止批量任务
  useEffect(
    () => () => {
      batchStopRef.current = true;
      abortRef.current?.abort();
    },
    []
  );

  const previewApp = useMemo(
    () => ({
      id: draft?.id || 'draft',
      name: draft?.name || '',
      url: previewUrl,
      icon: draft?.icon || '',
    }),
    [draft?.id, draft?.name, draft?.icon, previewUrl]
  );

  const openAdd = () => {
    setDraft(emptyDraft());
    setNameAuto(false);
    setNameNotice('');
    touchedRef.current = false;
    setMode('add');
  };

  const openEdit = (app) => {
    setConfirmId(null);
    setDraft({ id: app.id, name: app.name || '', url: app.url || '', icon: app.icon || '' });
    setNameAuto(false);
    setNameNotice('');
    touchedRef.current = false;
    setMode('edit');
  };

  const backToList = () => {
    setMode('list');
    setDraft(null);
    setConfirmId(null);
    setNameNotice('');
    setNameLoading(false);
    abortRef.current?.abort();
    abortRef.current = null;
    inflightRef.current = '';
  };

  const patchDraft = (patch) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev));

  const changeName = (value) => {
    touchedRef.current = true;
    setNameAuto(false);
    setNameNotice('');
    patchDraft({ name: value });
  };

  const lookupNameNow = () => {
    if (touchedRef.current) return;
    const url = normalizeUrl(draftRef.current?.url || '');
    if (!isValidUrl(url)) return;
    const name = draftRef.current?.name || '';
    if (name.trim() && !nameAuto && !isDomainName(name, url)) return;
    runSiteMeta(url).then((data) => {
      if (data) applySiteMeta(data, url);
    });
  };

  const moveToDock = (app) => {
    if (dockFull) {
      toast(`Dock 已满，最多 ${DOCK_LIMIT} 个图标`);
      return;
    }
    update((prev) => ({
      ...prev,
      apps: mergeZones(
        zoneApps(prev.apps, 'nav').filter((item) => item.id !== app.id),
        [...zoneApps(prev.apps, 'dock'), app]
      ),
    }));
  };

  const moveToNav = (app) => {
    update((prev) => ({
      ...prev,
      apps: mergeZones(
        [...zoneApps(prev.apps, 'nav'), app],
        zoneApps(prev.apps, 'dock').filter((item) => item.id !== app.id)
      ),
    }));
  };

  const removeApp = (app) => {
    const snapshot = apps;
    setConfirmId(null);
    update((prev) => ({ ...prev, apps: prev.apps.filter((item) => item.id !== app.id) }));
    toast(`已删除「${app.name}」`, {
      action: {
        label: '撤销',
        onClick: () => update((prev) => ({ ...prev, apps: snapshot })),
      },
    });
  };

  const handleSave = () => {
    if (!draft) return;
    if (!isValidUrl(draft.url)) {
      toast('请填写有效的网址');
      return;
    }
    const url = normalizeUrl(draft.url);
    const name = draft.name.trim().slice(0, 40) || hostOf(url) || '应用';
    const icon = draft.icon || '';

    if (draft.id) {
      update((prev) => ({
        ...prev,
        apps: prev.apps.map((item) => (item.id === draft.id ? { ...item, name, url, icon } : item)),
      }));
      toast('已保存');
    } else {
      const app = { id: createAppId(), name, url, icon, zone: 'nav' };
      update((prev) => ({ ...prev, apps: [...prev.apps, app] }));
      toast(`已添加「${name}」`);
    }
    backToList();
  };

  const autoIcon = () => {
    const domain = domainOfUrl(normalizeUrl(draft?.url || ''));
    if (!domain) {
      toast('先填一个网址，再自动获取图标');
      return;
    }
    patchDraft({ icon: '' });
    refreshIcon(domain, draft?.name || '');
    toast('正在按网址重新获取图标');
  };

  const useLetterIcon = () => patchDraft({ icon: ICON_LETTER });

  const handleIconFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_ICON_BYTES) {
      toast('图片太大了，请选 1MB 以内的图片');
      return;
    }
    const reader = new FileReader();
    reader.onload = (loadEvent) => patchDraft({ icon: String(loadEvent.target.result || '') });
    reader.readAsDataURL(file);
  };

  // 名称还等于域名的应用：给一个「重新获取名称」的批量入口
  const staleApps = useMemo(
    () => apps.filter((app) => isDomainName(app.name, app.url)),
    [apps]
  );

  const renameAll = async () => {
    if (batch) return;
    const targets = staleApps.slice(0, BATCH_LIMIT);
    if (!targets.length) return;

    batchStopRef.current = false;
    setBatch({ done: 0, total: targets.length });

    let changed = 0;
    let failed = 0;
    let limited = false;

    for (const app of targets) {
      if (batchStopRef.current) break;
      const url = normalizeUrl(app.url);
      let data = null;
      try {
        data = await api.siteMeta(url);
      } catch {
        data = null;
      }

      if (data?.reason === 'rate_limited') {
        limited = true;
        break;
      }

      if (data && data.name && data.source !== 'fallback') {
        const nextName = data.name;
        const domain = domainOfUrl(url);
        if (data.icon && domain) primeIcon(domain, data.icon);
        update((prev) => ({
          ...prev,
          apps: prev.apps.map((item) => (item.id === app.id ? { ...item, name: nextName } : item)),
        }));
        changed += 1;
      } else {
        failed += 1;
      }

      setBatch((prev) => (prev ? { ...prev, done: Math.min(prev.done + 1, prev.total) } : prev));
      await sleep(BATCH_GAP_MS);
    }

    setBatch(null);
    if (limited) toast('请求太频繁，已更新部分已保存，稍后再试');
    else if (changed) toast(`已更新 ${changed} 个名称${failed ? `，${failed} 个没读到` : ''}`);
    else toast('没有读到新的名称，稍后再试或手动修改');
  };

  // auto：按网址解析；letter：名称首字；uploaded：上传的图片；url：自定义图标地址
  const iconKind =
    draft?.icon === ICON_LETTER
      ? 'letter'
      : typeof draft?.icon === 'string' && draft.icon.startsWith('data:')
        ? 'uploaded'
        : isIconUrl(draft?.icon)
          ? 'url'
          : 'auto';

  const refreshLabel = batch
    ? `获取中 ${batch.done}/${batch.total}`
    : `重新获取名称 (${Math.min(staleApps.length, BATCH_LIMIT)})`;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="panel-strong lib-panel"
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          // 编辑页里按 Esc 先退回列表，再按一次才关面板
          if (!editing) return;
          event.preventDefault();
          backToList();
        }}
      >
        <DialogTitle className="sr-only">
          {mode === 'list' ? '应用库' : draft?.id ? '编辑应用' : '添加应用'}
        </DialogTitle>

        <div className="lib-pager" data-mode={mode}>
          {/* ---------------------------- 第一页：列表 ---------------------------- */}
          <div className="lib-page lib-page-list" aria-hidden={editing} inert={editing ? '' : undefined}>
            <header className="lib-head lib-head-list">
              <div className="lib-head-text">
                <span className="lib-title">应用库</span>
                <p className="lib-hint">
                  主导航 {navApps.length} 个 · Dock {dockApps.length}/{DOCK_LIMIT} 个
                </p>
              </div>
              {staleApps.length ? (
                <button
                  type="button"
                  className="lib-refresh"
                  onClick={renameAll}
                  disabled={Boolean(batch)}
                  title="按域名显示的应用会逐个去网站取真实名称"
                >
                  <Sparkles size={13} />
                  {refreshLabel}
                </button>
              ) : null}
            </header>

            <div className="lib-body no-scrollbar">
              {apps.length ? (
                apps.map((app) => {
                  const confirming = confirmId === app.id;
                  const inDock = app.zone === 'dock';
                  const moveLabel = inDock ? '移到主导航' : dockFull ? 'Dock 已满' : '移到 Dock';
                  return (
                    <div
                      key={app.id}
                      className={`lib-row${confirming ? ' is-confirming' : ''}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => openEdit(app)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          openEdit(app);
                        }
                      }}
                    >
                      <IconGlyph app={app} size={34} />
                      <span className="lib-row-meta">
                        <span className="lib-row-name">{app.name}</span>
                        <span className="lib-row-sub">
                          {inDock ? 'Dock' : '主导航'}
                          {hostOf(app.url) ? ` · ${hostOf(app.url)}` : ''}
                        </span>
                      </span>
                      <span
                        className="lib-row-actions"
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              className="lib-action-text"
                              onClick={() => setConfirmId(null)}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="lib-action-text is-danger"
                              onClick={() => removeApp(app)}
                            >
                              确认删除
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="lib-action"
                              title={moveLabel}
                              aria-label={moveLabel}
                              onClick={() => (inDock ? moveToNav(app) : moveToDock(app))}
                            >
                              {inDock ? <ArrowUpFromLine size={15} /> : <ArrowDownToLine size={15} />}
                            </button>
                            <button
                              type="button"
                              className="lib-action is-danger"
                              title="删除"
                              aria-label="删除"
                              onClick={() => setConfirmId(app.id)}
                            >
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </span>
                    </div>
                  );
                })
              ) : (
                <p className="lib-empty">还没有应用，点下面的「添加应用」加一个</p>
              )}
            </div>

            <footer className="lib-foot">
              <button type="button" className="lib-add" onClick={openAdd}>
                <Plus size={16} />
                添加应用
              </button>
            </footer>
          </div>

          {/* ---------------------------- 第二页：编辑 / 新增 ---------------------------- */}
          <div className="lib-page lib-page-form" aria-hidden={!editing} inert={!editing ? '' : undefined}>
            <header className="lib-head lib-head-form">
              <button type="button" className="lib-back" onClick={backToList}>
                <ChevronLeft size={17} />
                返回
              </button>
              <span className="lib-title">{draft?.id ? '编辑应用' : '添加应用'}</span>
            </header>

            <div className="lib-form no-scrollbar">
              <label className="lib-field">
                <span className="lib-label">网址</span>
                <input
                  className="glass-input lib-input"
                  value={draft?.url || ''}
                  placeholder="https://example.com/"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => patchDraft({ url: event.target.value })}
                  onBlur={lookupNameNow}
                />
              </label>

              <label className="lib-field">
                <span className="lib-label">名称</span>
                <span className={`lib-name-wrap${nameLoading ? ' is-loading' : ''}`}>
                  <input
                    className="glass-input lib-input"
                    value={draft?.name || ''}
                    placeholder={nameLoading ? '正在获取网站名称…' : '留空则用域名'}
                    aria-busy={nameLoading ? 'true' : 'false'}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => changeName(event.target.value)}
                  />
                  {nameLoading ? <span className="lib-spinner" aria-hidden="true" /> : null}
                </span>
                {nameNotice ? <span className="lib-note">{nameNotice}</span> : null}
              </label>

              <div className="lib-field">
                <span className="lib-label">图标</span>
                <div className="lib-icon-row">
                  <span className="lib-icon-preview">
                    <IconGlyph app={previewApp} size={48} radius={13} />
                  </span>
                  <div className="lib-icon-actions">
                    <button
                      type="button"
                      className={`lib-icon-btn${iconKind === 'auto' ? ' is-active' : ''}`}
                      onClick={autoIcon}
                    >
                      <RotateCw size={14} />
                      自动获取
                    </button>
                    <button
                      type="button"
                      className={`lib-icon-btn${iconKind === 'uploaded' ? ' is-active' : ''}`}
                      onClick={() => fileRef.current?.click()}
                    >
                      <ImageUp size={14} />
                      上传图片
                    </button>
                    <button
                      type="button"
                      className={`lib-icon-btn${iconKind === 'letter' ? ' is-active' : ''}`}
                      onClick={useLetterIcon}
                    >
                      <Type size={14} />
                      使用首字
                    </button>
                  </div>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleIconFile}
                />
                <button
                  type="button"
                  className="lib-advanced"
                  onClick={() => setAdvancedOpen((prev) => !prev)}
                >
                  {advancedOpen ? '收起自定义图标地址' : '自定义图标地址'}
                </button>
                {advancedOpen ? (
                  <input
                    className="glass-input lib-input"
                    value={iconKind === 'url' ? draft.icon : ''}
                    placeholder="https://… 或 data:image/…"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => patchDraft({ icon: event.target.value.trim() })}
                  />
                ) : null}
                {!advancedOpen && iconKind === 'letter' ? (
                  <span className="lib-note">当前固定使用名称首字</span>
                ) : null}
                {!advancedOpen && iconKind === 'uploaded' ? (
                  <span className="lib-note">已使用上传的图片</span>
                ) : null}
              </div>
            </div>

            <footer className="lib-form-actions">
              <button type="button" className="lib-cancel" onClick={backToList}>
                取消
              </button>
              <button type="button" className="lib-save" onClick={handleSave}>
                保存
              </button>
            </footer>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AppLibraryDialog;
