# TAKT --- Technical Architecture

## 1. 技术基线

-   React + Vite + TypeScript。
-   Vite，不使用 Next.js/SSR。
-   React Router Declarative Mode（应用需要路由时）。
-   Zustand 仅用于 UI/设置状态，不作为训练状态机。
-   Motion 用于主要 UI 动效；优先 CSS/SVG，暂不引入 GSAP。
-   Dexie + IndexedDB。
-   vite-plugin-pwa。
-   Vitest + Playwright。
-   Web Audio API、HTMLAudioElement、SpeechSynthesis。
-   Screen Wake Lock API（能力增强，不是依赖）。

## 2. 核心架构原则

**React 不负责计时。**

分层： 1. React UI：页面、组件、动画、交互。 2. Workout
Runtime：状态机、命令、时间轴定位、事件。 3.
Clock/Timeline：时间源、绝对时间计算、协议时间轴。 4. Audio
Engine：提示音、语音、调度、队列。 5.
Persistence：IndexedDB、快照、迁移、备份。 6. Platform
Adapter：Visibility、Wake Lock、Media Session、能力探测。

核心模块不得依赖 React DOM。UI 通过订阅接口获取状态，可使用
`useSyncExternalStore`。

## 3. 推荐目录

``` text
src/
├── app/
│   ├── App.tsx
│   ├── router.tsx
│   └── providers/
├── features/
│   ├── home/
│   ├── workout-editor/
│   ├── workout-player/
│   ├── workout-history/
│   └── settings/
├── core/
│   ├── domain/
│   │   ├── workout/
│   │   ├── protocol/
│   │   └── session/
│   ├── timer/
│   │   ├── clock/
│   │   ├── timeline/
│   │   ├── engine/
│   │   ├── state-machine/
│   │   ├── commands/
│   │   └── recovery/
│   └── events/
├── services/
│   ├── audio/
│   ├── storage/
│   └── pwa/
├── platform/
│   ├── wake-lock/
│   ├── visibility/
│   ├── media-session/
│   ├── notifications/
│   └── capabilities/
├── design-system/
│   ├── tokens/
│   ├── components/
│   ├── typography/
│   ├── icons/
│   └── motion/
├── shared/
└── tests/
```

目录可随实现调整，但不得破坏层次边界。

## 4. 训练领域模型

WorkoutPlan、WorkoutProtocol、WorkoutSession、TimelineSegment
应有明确类型。

协议采用 TypeScript 判别联合类型，不用 `Record<string, unknown>`
作为长期模型。

不同协议拥有独立配置和 Timeline Generator，最终可输出统一时间轴。注意
EMOM/AMRAP
等协议可能需要表达时间窗口、任务目标或循环语义，不可为了复用而丢失协议含义。

时间轴片段建议使用： - id - phase - round - startMs - endMs -
exerciseId（可选） - 其他协议需要的可追溯元数据

时间单位统一为毫秒；区间采用 `[startMs, endMs)`，避免边界重叠。

## 5. Clock 与计时

禁止每秒递减式 `setInterval` 作为计时真值。

使用绝对时间锚点： - 当前页面运行时使用 `performance.now()`。 -
跨页面/重载恢复使用 `Date.now()` 时间戳和快照。 - 音频排程使用
`AudioContext.currentTime`。

不得将 `performance.now()` 持久化后跨页面比较。

Clock 接口应可注入：

``` ts
interface Clock {
  monotonicNow(): number;
  wallNow(): number;
}
```

生产环境 BrowserClock；测试使用 FakeClock。

暂停时记录已消耗时间；恢复时重新建立锚点。页面恢复后重新定位时间轴，不依赖后台期间的定时器执行。

系统时间被用户调整、设备时钟异常或恢复时间无法可信计算时，必须有降级策略和诊断记录，不得声称仍可精确恢复。

## 6. Runtime 与事件

Runtime 提供明确命令： - START - PAUSE - RESUME - SKIP - PREVIOUS -
ADJUST_TIME - CANCEL

每个命令需定义合法状态、转换结果和边界行为。

训练事件使用稳定唯一
ID。恢复时根据已处理事件记录去重。过期倒数和阶段提醒不补播。

不需要完整 Event Sourcing。优先使用 Session
快照、少量关键事件和提醒去重记录。

## 7. Audio Engine

短提示音：Web Audio API / AudioBuffer / GainNode。 固定语音：预录音频。
动态语音：SpeechSynthesis。 用户自定义音频：本地文件，需大小限制。

Lookahead Scheduler 初始参数可从 50ms 检查间隔、200ms
提前调度窗口开始，必须实测调优。

音频状态： - locked - ready - playing - interrupted - suspended - error

音频未解锁或中断不得影响 Runtime。后台音频无法保证，不能用静音音频保活。

## 8. Persistence

Dexie 数据表建议： - workoutPlans - workoutSessions - activeSession -
userSettings - audioAssets（元数据/Blob，视体积策略） - appMeta

关键状态变化立即保存；正常运行每 3--5
秒轻量快照。visibilitychange/pagehide
只能尽力保存，不能依赖异步写入必定成功。

提供 schema 版本与迁移。IndexedDB
失败时，当前前台训练应尽可能继续运行，并向用户显示数据保存异常。

## 9. PWA

建议使用 vite-plugin-pwa，第一版可用 generateSW；复杂推送/缓存需求再评估
injectManifest。

缓存策略： - HTML/App Shell：Network First + 离线回退。 -
JS/CSS：Precache。 - 字体、图片、内置音效：Cache First。 -
用户数据：IndexedDB。

训练过程中不要自动切换到新版本。Service Worker 进入
waiting，训练期间延迟激活，训练结束后提示用户更新。避免 skipWaiting
导致旧页面与新资源混用。

## 10. 平台适配

Wake Lock： - 用户手势开始训练后申请。 - 页面不可见时可能被释放。 -
页面重新可见后尝试重新申请。 - 失败不影响计时。

Media Session 是可选增强，不是后台计时器。

Notifications/Web Push 不得被描述为精确本地闹钟。

能力检测只表示 API 可用，不代表系统允许持续执行。

## 11. 性能

-   rAF 只负责视觉，不负责训练真值。
-   避免每帧 React 整页重渲染。
-   训练状态与 UI 状态分离。
-   高级编辑器拖拽、图表等按需加载。
-   视觉动画不阻塞计时和音频调度。
