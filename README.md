# TAKT

**CONTROL YOUR RHYTHM.**

专业运动间歇计时工具（Performance Timer / Interval Timer）。Mobile-first、Local-first、Offline-first 的 Web/PWA 应用：React 只负责 UI，计时真值由独立、可测试、可恢复的核心 Runtime 负责。

已完成 **Phase 0 → Phase 5** 的核心产品闭环：创建 / 快捷配置训练 → 保存计划 → 开始 → 暂停 / 继续 → 跳过 / 上一阶段 → 调整时间 → 完成 → 总结 → 再次训练；支持训练历史、计划管理、本地数据备份导入、PWA 离线与更新策略。

> 当前验证范围：自动化测试、headless Chrome 端到端测试与移动/桌面视口截图；**真实 iOS / Android 设备验证尚未执行**，清单见 [`docs/REAL_DEVICE_TEST_CHECKLIST.md`](docs/REAL_DEVICE_TEST_CHECKLIST.md)。

---

## 应用截图

截图由真实 Chrome（headless）渲染应用生成，保存在 [`screenshots/`](screenshots)。

<p align="center">
  <img src="screenshots/home-mobile.png" alt="TAKT Home" width="250" />
  <img src="screenshots/player-mobile.png" alt="TAKT Workout Player" width="250" />
  <img src="screenshots/summary-mobile.png" alt="TAKT Workout Summary" width="250" />
</p>
<p align="center">
  <sub>Home · Workout Player · Workout Summary</sub>
</p>

<p align="center">
  <img src="screenshots/builder-mobile.png" alt="TAKT Workout Builder" width="250" />
  <img src="screenshots/plans-mobile.png" alt="TAKT Workout Plans" width="250" />
  <img src="screenshots/settings-mobile.png" alt="TAKT Settings" width="250" />
</p>
<p align="center">
  <sub>Workout Builder · Plans · Settings</sub>
</p>

<p align="center">
  <img src="screenshots/home-desktop.png" alt="TAKT Home Desktop" width="560" />
  <img src="screenshots/player-desktop.png" alt="TAKT Player Desktop" width="560" />
</p>
<p align="center">
  <sub>桌面端 Home · Workout Player</sub>
</p>

更多截图：`player-paused-mobile.png`、`player-landscape.png`、`quick-setup-mobile.png`、`quick-setup-desktop.png`、`history-mobile.png`、`history-detail-mobile.png`、`summary-desktop.png`。

---

## 功能概览

### 训练模式

- **Tabata**：8 轮 20 秒运动 / 10 秒休息
- **HIIT**：自定义运动 / 休息 / 轮数
- **Boxing**：回合制运动 / 休息（复用 HIIT 协议）
- **EMOM**：每分钟完成指定任务
- **AMRAP**：固定时间内尽可能多轮，支持记录完成轮数与动作进度
- **Custom**：快捷自定义或完整编辑器
- **Open Timer**：不限时正计时

### 核心页面

- **Home**：品牌入口、7 种快捷模式、常用/已保存计划、最近训练、未完成训练恢复卡片。
- **Quick Setup**：参数配置、总时长预览、校验、保存计划、直接开始。
- **Workout Builder**：分组/循环组、重复次数、轮间休息、步骤增删/复制/拖拽/上下移动、核心时间轴预览、草稿自动保存与刷新恢复。
- **Workout Player**：大数字倒计时/正计时、SVG 圆环、阶段/动作/下一阶段/轮次/整体进度、暂停/继续、跳过、上一阶段、±15 秒调整、结束二次确认、音效/语音/快速静音、横竖屏与 Safe Area 适配。
- **Workout Summary**：计划时长、墙钟经过、有效训练、实际运动/休息/准备、完成轮数/阶段、跳过/调整说明、再次训练。
- **History**：历史列表、日期筛选（全部/今天/7 天/30 天）、累计统计、详情、再次训练、删除记录。
- **Plans**：全部/常用筛选、收藏、编辑、复制、删除、开始。
- **Settings**：声音（主题/开关/音量/语音语言/语速/动作名/倒数/试听）、显示与操作偏好、默认训练参数、JSON 导出与冲突可控的导入、平台能力与 PWA 状态。

### 平台与体验

- **绝对时间锚点**：运行中使用 `monotonicNow`，跨页面恢复使用 `wallNow` + 快照，不依赖 `setInterval` 递减。
- **中断恢复**：刷新/重开后可“继续训练 / 放弃”，重新定位时间轴，不补播过期提醒。
- **音频与语音**：TACTICAL / CLASSIC / SUBTLE 三套主题；事件优先级队列、打断、过期不补播、异常隔离；独立 SpeechSynthesis 队列与中英文短句；AudioContext 用户手势解锁与降级。
- **平台能力**：Screen Wake Lock、Media Session、页面生命周期协调（visible/hidden/pagehide/pageshow）、平台能力检测（API 存在 vs 当前可用）。
- **PWA**：Manifest、Service Worker 预缓存、离线启动、prompt 更新策略；训练期间延迟更新。
- **本地数据**：Dexie + IndexedDB Schema v3；JSON 备份/导入（跳过冲突或覆盖同 ID）；计划、历史、设置全部本地保存。

---

## 技术栈

- React 19 + TypeScript（strict）+ Vite 8
- React Router 7
- Dexie 4 + IndexedDB（本地数据）
- Web Audio API + SpeechSynthesis + Screen Wake Lock + Media Session
- vite-plugin-pwa 2（generateSW / prompt 更新）
- Vitest 5 + fake-indexeddb（单元测试）
- Playwright Core（真实 Chrome headless E2E 与截图）

## 快速开始

环境要求：Node.js 22+、npm。

```bash
npm install
npm run dev
```

打开 Vite 输出的本地地址即可。

生产构建与 PWA 预览：

```bash
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

> PWA / Service Worker / 离线能力需使用 `build + preview`（或部署到 HTTPS），`npm run dev` 下不启用 Service Worker。完整部署与缓存要求见 [`docs/RELEASE.md`](docs/RELEASE.md)。

## 常用脚本

| 脚本                              | 说明                                                   |
| --------------------------------- | ------------------------------------------------------ |
| `npm run dev`                     | 启动 Vite 开发服务器                                   |
| `npm run build`                   | TypeScript 类型检查 + 生产构建（生成 PWA Manifest/SW） |
| `npm run preview`                 | 预览生产构建产物                                       |
| `npm test`                        | 运行全部 Vitest 测试                                   |
| `npm run test:watch`              | Vitest 监听模式                                        |
| `npm run typecheck`               | `tsc -b` 严格类型检查                                  |
| `npm run lint`                    | ESLint（含 core 边界规则）                             |
| `npm run format` / `format:check` | Prettier 格式化 / 检查                                 |

## 测试与验证

当前最新结果：

- **36 个测试文件，371 个单元/集成测试全部通过**
- `npm run lint`、`npm run typecheck`、`npm run format:check`、`npm run build` 全部通过
- core 层不依赖 React / DOM / 浏览器 API；全项目无 `setInterval`
- 真实 Chrome headless E2E 通过：完整训练闭环、History、Plans、Builder 草稿刷新恢复、Settings、Manifest/Service Worker 激活、离线重载

运行 E2E 与刷新截图：

```bash
# 终端 1
npm run build
npm run preview -- --host 127.0.0.1 --port 4173

# 终端 2
node scripts/e2e-phase4.mjs
```

覆盖范围包括：

- 协议校验、时间轴生成/校验、Open Timer、Custom 分组
- FakeClock、Runtime 状态机/命令/暂停/跳过/回退/调整/跨越阶段/事件去重
- 快照恢复、DB v1→v3 升级、保存失败隔离、过期/损坏快照
- 音频/语音队列、优先级打断、解锁/中断恢复、失败隔离
- Wake Lock、Media Session、PlatformCoordinator、PWA 更新延迟
- ActiveWorkoutService 全流程、生命周期、恢复/放弃、历史总结
- 数据导入冲突策略（skip / overwrite）与统计兼容重建

---

## 架构概览

```text
UI (features / design-system)
        │ 订阅状态 / 发送命令
App Services (AppServices / ActiveWorkoutService / SettingsService / PwaUpdateManager)
        │
        ├── core/                 纯 TypeScript，不依赖 React/浏览器 API
        │   ├── domain/           WorkoutPlan / WorkoutProtocol / WorkoutSession / WorkoutSummary
        │   ├── timer/            Clock / Timeline / Runtime / 状态机 / 命令 / 恢复
        │   └── events/           稳定事件 ID、去重与调度
        │
        ├── services/             运行时 Driver、存储、音频、设置、PWA
        └── platform/             Clock、rAF、生命周期、Audio、Wake Lock、Media Session、能力检测、PWA
```

关键设计原则：

- React 不负责计时；唯一训练状态来自 Runtime + Session。
- 时间统一为整数毫秒；时间轴区间为 `[startMs, endMs)`。
- 页面切换/隐藏/恢复由 `PlatformCoordinator` 统一协调 Driver、AudioEngine 与 Wake Lock。
- 平台能力不可用或失败时降级并报告，不影响核心计时。
- 数据库新增字段只追加 Schema 版本，不修改已发布版本。

## 目录结构

```text
src/
├── app/                   # 入口、路由、AppServices、ActiveWorkoutService、通知与 PWA 提示
├── features/              # home / plans / quick-setup / workout-editor / workout-player / workout-summary / workout-history / settings
├── core/                  # domain / timer / events（纯 TS 核心）
├── services/              # runtime / storage / audio / settings / pwa
├── platform/              # clock / scheduling / visibility / runtime / audio / wake-lock / media-session / capabilities / pwa / storage / files
├── design-system/         # components（Icons / Controls / PageHeader）与样式
├── shared/                # ObservableStore / 格式化 / ID
├── tests/                 # fake-indexeddb、Driver/Audio 测试替身
└── main.tsx / index.css
public/                    # Manifest 图标、favicon、使用说明、隐私说明、robots.txt
screenshots/               # 手机 / 桌面 / 横屏应用截图
scripts/e2e-phase4.mjs     # 真实 Chrome E2E 与截图脚本
docs/                      # 产品、架构、阶段、发布与真机测试文档
```

## 统计口径（训练总结）

- **计划时长**：时间轴总长度；Open Timer 为“不限时”。
- **墙钟经过时间**：开始到结束的墙钟时间，包含暂停、后台与 PREVIOUS 回退前耗时。
- **有效训练时间**：当前执行路径上实际经历的 ready/work/rest 时长，不含暂停；跳过前已用时间计入，PREVIOUS 回退的旧尝试不计入。
- **完成轮数**：AMRAP 使用用户记录轮数；轮次协议统计非跳过工作轮；无轮次协议展示完成阶段数。
- 统计由核心 `buildWorkoutSummary` 计算，终态记录持久化 `summary`，旧记录提供兼容重建。

## 数据与隐私

- 训练计划、历史、设置、草稿均保存在当前设备本地；没有账号系统、云同步、广告或统计 SDK。
- 支持在 Settings 导出 JSON 备份与导入（先校验，再选择跳过冲突或覆盖同 ID）。
- 详见应用内使用说明 `/guide.html` 与隐私说明 `/privacy.html`。

## 已知限制

- 尚未在 iOS Safari / Android Chrome / 主屏幕 PWA 真机上实测安装、锁屏、后台、Wake Lock、音频中断与 60 分钟连续运行。
- 提示音为代码定义的合成音色，正式商业级音效素材与设备外放调优尚未完成。
- Builder 拖拽排序为桌面 HTML5 拖拽；移动端提供上移/下移按钮。
- 主包约 515 kB（gzip ~155 kB），尚未做路由级代码分割；无障碍深度审计待补。
- `/summary` 依赖当前会话内存，完成后直接刷新该路由会显示空状态；可进入 `/history` 查看持久化记录。
- 纯 Web 无法保证人为修改系统时间后的跨页面恢复绝对准确；不承诺后台/锁屏持续计时或提醒。

## 文档

- [`docs/PROJECT.md`](docs/PROJECT.md) — 项目定位与品牌原则
- [`docs/PRD.md`](docs/PRD.md) — 产品需求
- [`docs/DESIGN-SYSTEM.md`](docs/DESIGN-SYSTEM.md) — 视觉与声音设计规范
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — 技术架构
- [`docs/CORE-POC.md`](docs/CORE-POC.md) — 核心验证计划与验收标准
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — 阶段路线与决策记录
- [`docs/RELEASE.md`](docs/RELEASE.md) — 构建、部署、缓存与 PWA 更新策略
- [`docs/REAL_DEVICE_TEST_CHECKLIST.md`](docs/REAL_DEVICE_TEST_CHECKLIST.md) — 真机测试清单（待执行）
- [`docs/CLAUDE.md`](docs/CLAUDE.md) — 项目协作指令
