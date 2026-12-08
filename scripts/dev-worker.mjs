/**
 * 本地 Worker 启动脚本：
 * 读取 .dev.vars / dev.vars（KEY=VALUE 每行一个），转成 --var 传给 wrangler dev。
 * 某些 wrangler 版本在存在 .env 时不会自动读取 .dev.vars，这里显式传递，避免把密钥写进仓库。
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const file = ['dev.vars', '.dev.vars'].find((name) => existsSync(name));
if (!file) {
  console.error('未找到 dev.vars / .dev.vars，请先创建并写入 ADMIN_PASSWORD / PASSWORD_PEPPER');
  process.exit(1);
}

const args = ['wrangler', 'dev', '--port', '8787'];

for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) continue;
  const index = line.indexOf('=');
  if (index < 0) continue;
  const key = line.slice(0, index).trim();
  const value = line.slice(index + 1).trim().replace(/^["']|["']$/g, '');
  if (!key) continue;
  args.push('--var', `${key}:${value}`);
}

const child = spawn('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
child.on('exit', (code) => process.exit(code ?? 0));
