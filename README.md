# AI 客服（Cloudflare Workers）

这是原 Flask 客服系统的 Workers 版本，功能路径保持一致。部署说明见 [项目开发计划.md](./项目开发计划.md)。

## GitHub 自动部署

把**本目录**作为仓库根目录推送到 `main` 或 `master`。不要把外层旧项目一并推送，那里有密钥、聊天记录和用户图片。

在仓库 Secrets 中填写：

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `ADMIN_PASSWORD`（至少 6 位）
- `ADMIN_USERNAME`（可选，默认 `admin`）

API 令牌需要 Workers Scripts、D1、R2 的编辑权限。账号若从未用过 R2，先在 Cloudflare 控制台开通一次。

推送后 Actions 会创建 D1 数据库和 R2 存储桶、建表、写入后台密码并部署。自定义域名在 Workers 控制台绑定，不用改代码。

## 本地预览

```bash
npm install
npm run db:local
npx wrangler dev
```

本地后台账号是 `admin` / `admin123`。打开 `http://127.0.0.1:8787/login`，H5 测试页是 `/test_h5.html`。

模型密钥、微信、抖店和 Telegram 都在部署后的后台里填写，不放在仓库里。
