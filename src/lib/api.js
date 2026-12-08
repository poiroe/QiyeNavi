/**
 * Worker API 封装：所有请求同源、带 Cookie，不做轮询。
 * 返回统一为 JSON，非 2xx 抛出带 status/code 的 Error。
 */
async function request(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const error = new Error(data?.error || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = data?.code;
    throw error;
  }
  return data;
}

const withTimeout = (promise, ms, fallback) =>
  Promise.race([
    promise,
    new Promise((resolve) => {
      setTimeout(() => resolve(fallback), ms);
    }),
  ]);

export const api = {
  session: () => request('/session'),

  login: (password) => request('/auth/login', { method: 'POST', body: { password } }),

  register: (code, password) =>
    request('/auth/register', { method: 'POST', body: { code, password } }),

  logout: () => request('/auth/logout', { method: 'POST', body: {} }),

  getState: () => request('/state'),

  saveState: (data) => request('/state', { method: 'PUT', body: { data } }),

  getIcons: (domains) =>
    request(`/icons?domains=${encodeURIComponent(domains.join(','))}`),

  saveIcons: (items) => request('/icons', { method: 'POST', body: { items } }),

  clearIcons: () => request('/icons', { method: 'DELETE' }),

  weather: (city) => request(`/weather${city ? `?city=${encodeURIComponent(city)}` : ''}`),

  /** 站点名称 + apple-touch-icon（Worker 代取，5 秒后回退域名） */
  siteMeta: (url, signal) => request(`/site-meta?url=${encodeURIComponent(url)}`, { signal }),

  background: () => request('/background'),

  adminSession: () => request('/admin/session'),

  adminLogin: (password) => request('/admin/login', { method: 'POST', body: { password } }),

  adminInvites: () => request('/admin/invites'),

  adminCreateInvite: () => request('/admin/invites', { method: 'POST', body: {} }),
};

export const safe = (promise, fallback, ms = 6000) => withTimeout(promise, ms, fallback);
