# TAKT --- Release & Deployment Guide

## 1. 构建

```bash
npm ci
npm test
npm run lint
npm run typecheck
npm run format:check
npm run build
```

构建产物位于 `dist/`，静态部署即可（无服务端依赖）：

- `index.html`、`assets/*`（JS/CSS）
- `manifest.webmanifest`
- `sw.js`、`workbox-*.js`
- `favicon.svg`、`robots.txt`、`guide.html`、`privacy.html`
- `icons/*`（192 / 512 / apple-touch-icon）

## 2. 部署要求

- 必须使用 **HTTPS**（`localhost` 例外）以启用 Service Worker、PWA 安装、Wake Lock 等安全上下文能力。
- 应用按根路径 `/` 部署；如部署到子路径，需要同步调整 Vite `base`、Manifest `start_url`/`scope`、`sw.js` scope 与路由 basename。
- 推荐缓存策略（由托管平台/边缘配置实现）：
  - `sw.js`、`workbox-*.js`、`manifest.webmanifest`：`Cache-Control: no-cache`（确保更新检查及时）。
  - `assets/*`（带 hash）：`Cache-Control: public, max-age=31536000, immutable`。
  - `index.html`：`Cache-Control: no-cache` 或短缓存，由 Service Worker 的 `navigateFallback` 负责离线回退。
- 所有应用路由（`/quick/*`、`/builder`、`/player`、`/summary`、`/settings`、`/history`、`/plans`）应回退到 `index.html`（SPA fallback）；Service Worker 已配置 `navigateFallback: 'index.html'`。

## 3. 版本更新策略

- PWA 使用 `registerType: 'prompt'` + `skipWaiting: false` + `clientsClaim: false`：
  - 新 Service Worker 安装完成后进入 waiting，不会自动切换正在使用的版本。
  - 应用通过 `PwaUpdateManager` 检测 `needRefresh` 并提示更新。
  - 训练 `running` / `paused` 期间延迟激活（更新横幅按钮禁用，Toast 说明训练结束后更新）。
  - 训练结束（`complete` / `cancelled`）后提示用户应用新版本；用户确认后调用 `updateSW(true)` 重新加载页面。
- 缓存清理：Workbox `cleanupOutdatedCaches: true`，旧版本 precache 在激活新 SW 后清理。
- 数据兼容：
  - IndexedDB 当前 Schema 版本 `3`（`workoutPlans` / `workoutSessions` / `sessionSnapshots` / `userSettings`）。
  - 任何新增字段/索引必须追加新版本 `.version(n).stores(...).upgrade(...)`，不得修改已发布 v1/v2/v3 定义。
  - `SessionSnapshot` 目前版本 `1`；若快照字段变化需提升快照版本并提供旧版本解析/迁移或明确拒绝（安全降级）。
  - `TaktBackup` 目前 `format: 'takt-backup'`, `version: 1`；导入时校验并兼容缺失的新字段（如旧备份缺少 favorite/summary/uiSettings）。

## 4. 发布前检查清单

- [ ] `npm test`、`npm run lint`、`npm run typecheck`、`npm run format:check`、`npm run build` 全部通过。
- [ ] 在 HTTPS 环境验证 Manifest、Service Worker 激活、离线重载、安装到主屏幕。
- [ ] 在 `dist/` 确认 `sw.js`、`manifest.webmanifest`、`privacy.html`、`guide.html`、图标齐全。
- [ ] 验证 PWA 更新流程（连续部署两个不同构建，确认训练期间延迟更新、结束后提示）。
- [ ] 真实设备测试清单完成并记录（见 `docs/REAL_DEVICE_TEST_CHECKLIST.md`）。
- [ ] 检查隐私说明与使用说明链接可访问。
- [ ] 替换正式品牌图标/启动画面素材（如需要）。

## 5. 已知平台边界（发布说明需保留）

- 浏览器可能挂起后台/锁屏页面；TAKT 不承诺锁屏后持续运行 JS、后台精准提醒或 SpeechSynthesis 后台执行。
- AudioContext 需要用户手势解锁；Voice 能力取决于设备语音与系统。
- 不使用静音音频保活 Hack；不将 Service Worker 或 Web Push 作为计时器/精准闹钟。
- 本地数据可能被浏览器清理，建议用户定期在“设置 → 数据管理”导出 JSON 备份。