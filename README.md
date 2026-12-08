# 栖页 · QiyeNavi

一个现代化的导航页面，帮助您快速访问常用网站和应用。

多用户，数据隔离，跨设备同步。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/poiroe/QiyeNavi)

基于 [Navinocode](https://github.com/XuYouo/Navinocode)（MIT）二次发布。

![栖页 QiyeNavi 首页](screenshot.webp)

## 功能

- 邀请码注册，管理员在 `/admin` 生成邀请码
- 主导航和 Dock 分开摆放，四个区域可以拖动和缩放
- 添加应用时自动获取站点名称和图标，也可以上传图片或使用首字图标；图标按多级来源探测，最后一级由 Worker 代取 Google s2，国内网络也能命中
- 随机壁纸、时钟、天气和搜索
- 设置、图标和布局跨设备同步

## Cloudflare Workers 部署

### 一键部署

点上面的 Deploy to Cloudflare 按钮。Cloudflare 会把仓库复制到你的 GitHub 账号，自动创建 KV 和 D1，并接好 Workers Builds。以后往复制出来的仓库推送代码，站点会自动更新。

部署时填两个 Secret：

- `ADMIN_PASSWORD`：`/admin` 的登录密码
- `PASSWORD_PEPPER`：随机长字符串，用于密码哈希和会话签名。可以用 `openssl rand -hex 32` 生成，设置后不要更换，否则已有账号无法登录

部署完成后打开站点，进入 `/admin` 生成邀请码，再回首页注册。

`wrangler.toml` 里故意不写 KV 和 D1 的 ID。首次部署时 Cloudflare 会在你的账号里创建资源并绑定到 Worker，不需要先建 KV、D1，也不要填作者账号的资源 ID。

### 连接 GitHub 自动部署

先 Fork 这个仓库，然后在 Cloudflare 里打开 Workers & Pages，创建应用并导入仓库；如果 Worker 已经存在，就打开这个 Worker 的 Settings → Builds → Connect。

- 生产分支：`main`
- 构建命令：`npm run build`
- 部署命令：`npm run deploy`

再到 Worker 的 Settings → Variables and Secrets 里添加 `ADMIN_PASSWORD` 和 `PASSWORD_PEPPER`。部署命令会先执行 D1 迁移，再部署 Worker。

### 本地部署

```bash
npm install
npx wrangler login
npm run build
npx wrangler deploy
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put PASSWORD_PEPPER
npm run db:migrate
```

第一次 `wrangler deploy` 会自动创建 KV 和 D1，并把资源 ID 写回本地的 `wrangler.toml`。这些 ID 不是密钥，但只属于你的 Cloudflare 账号；如果不想公开，提交代码时不要带上这部分改动。

以后更新：

```bash
npm run build
npm run deploy
```

注意：项目使用 Node 22。非生产分支的预览部署会共用生产环境的 KV 和 D1，不要在预览环境里试注册或删号。天气城市需要填拼音，例如 `hangzhou`。

## 本地开发

新建 `dev.vars`，写入 `ADMIN_PASSWORD` 和 `PASSWORD_PEPPER`，然后分别启动 Worker 和前端：

```bash
npm run db:migrate:local
npm run dev:worker
npm run dev
```

本地 Worker 没有外网，也拿不到 Cloudflare 的定位信息，所以天气、站点图标抓取和 `/api/favicon` 的 Google 代取都只能回退到兜底结果。

## 来源与许可

本项目基于 [Navinocode](https://github.com/XuYouo/Navinocode) 二次发布。

项目使用 MIT License，原始版权声明保留在 [`LICENSE`](./LICENSE) 中。
