# 栖页 · QiyeNavi

一个现代化的导航页面，帮助您快速访问常用网站和应用。

多用户，数据隔离，跨设备同步。

基于 Navinocode（MIT，https://github.com/XuYouo/Navinocode）二次发布。

## 功能

- 邀请码注册，管理员在 `/admin` 生成邀请码
- 主导航和 Dock 分开摆放，四个区域可以拖动和缩放
- 添加应用时自动获取站点名称和图标，也可以上传图片或使用首字图标
- 随机壁纸、时钟、天气和搜索
- 设置、图标和布局跨设备同步

## cloudflare workers部署

先创建 KV 和 D1：

```bash
npx wrangler kv namespace create NAV_KV
npx wrangler d1 create qiyenavi
```

把返回的 ID 填入 `wrangler.toml`：

```toml
[[kv_namespaces]]
binding = "NAV_KV"
id = "KV ID"

[[d1_databases]]
binding = "NAV_DB"
database_name = "qiyenavi"
database_id = "D1 Database ID"
```

然后在 Cloudflare Workers Builds 里连接这个 GitHub 仓库：

- 构建命令：`npm run build`
- 部署命令：`npx wrangler deploy`
- 生产分支：`main`

再添加两个 Secret：

- `ADMIN_PASSWORD`：`/admin` 的登录密码
- `PASSWORD_PEPPER`：密码和会话签名的盐，设置后不要更换，否则已有账号无法登录

首次部署后运行数据库迁移：

```bash
npm run db:migrate
```

也可以在 Cloudflare 的 D1 Console 里执行 `migrations/0001_init.sql`。

最后打开站点，进入 `/admin` 生成邀请码，再回首页注册。

本地部署也可以：

```bash
npm install
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put PASSWORD_PEPPER
npm run db:migrate
npm run deploy
```

注意：项目使用 Node 18。非生产分支的预览部署会共用生产环境的 KV 和 D1，不要在预览环境里试注册或删号。天气城市需要填拼音，例如 `hangzhou`。

## 本地开发

新建 `dev.vars`，写入 `ADMIN_PASSWORD` 和 `PASSWORD_PEPPER`，然后分别启动 Worker 和前端：

```bash
npm run db:migrate:local
npm run dev:worker
npm run dev
```

本地 Worker 没有外网，也拿不到 Cloudflare 的定位信息，所以天气和站点图标抓取只能回退到兜底结果。

## 来源与许可

本项目基于 [Navinocode](https://github.com/XuYouo/Navinocode) 二次发布。

项目使用 MIT License，原始版权声明保留在 [`LICENSE`](./LICENSE) 中。
