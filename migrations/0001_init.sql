-- 0001_init.sql
-- 账号（仅密码，无用户名）：只保存 HMAC-SHA256(password, PASSWORD_PEPPER) 的 hex 结果
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_password_hash ON users (password_hash);

-- 一次性邀请码，7 天过期
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_invites_created_at ON invites (created_at DESC);

-- 每个账号一份独立的页面数据（JSON）
CREATE TABLE IF NOT EXISTS user_state (
  user_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
