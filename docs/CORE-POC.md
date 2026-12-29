# TAKT --- Core PoC Plan & Acceptance

## 1. 目标

先验证最关键的技术风险，再建设完整产品。PoC
不追求页面完整度，追求可测量、可复现、可验收。

## 2. PoC 范围

包含： - 项目骨架。 - Workout domain 和 Timeline Generator。 - FakeClock
/ BrowserClock。 - Workout Runtime 状态机。 -
基础测试播放器与调试面板。 - Audio Engine。 - IndexedDB 快照与恢复。 -
Visibility、Wake Lock 等平台适配验证。 - 真实设备测试。

不包含完整 Home、Builder、History、Summary 的最终 UI。

## 3. 分阶段

### Phase 0 --- 项目骨架

-   Vite + React + TypeScript。
-   ESLint、Prettier、Vitest。
-   基础目录。
-   Clock 接口和 FakeClock 初始实现。
-   测试脚本与 README。

验收：项目可启动、测试可运行、core 不依赖 React。

### Phase 1 --- Timeline Generator

-   Tabata、HIIT、Custom 基础生成器。
-   时间轴校验器。
-   统一毫秒单位。
-   边界测试、空计划、零时长、轮数等异常测试。

验收：相同输入确定性输出；片段无重叠/意外空隙；总时长准确。

### Phase 2 --- Clock Engine + Runtime

-   绝对时间锚点。
-   状态机和命令。
-   暂停/继续、跳过、上一阶段、调整时间、取消、完成。
-   事件 ID 与去重。

验收：FakeClock
可推进时间；不使用递减计时；暂停时间不计入训练时间；边界切换正确。

### Phase 3 --- PoC Player

-   WORK/REST/READY/PAUSED/COMPLETE。
-   大倒计时、SVG 圆环、轮次信息。
-   暂停、跳过、结束。
-   调试面板：Runtime、Audio、Visibility、Wake Lock、Persistence 状态。

验收：UI 只订阅 Runtime；卸载 UI
不破坏核心状态；不因每帧刷新造成整页重渲染。

### Phase 4 --- Audio Engine

-   AudioContext 解锁。
-   音效合成与预加载。
-   SpeechSynthesis。
-   队列、优先级、过期事件取消。
-   中断和恢复状态。

验收：音频不可用不影响计时；事件不重复；前台音效可测量。

### Phase 5 --- Persistence + Recovery

-   Dexie schema。
-   Session 快照。
-   关键事件立即保存。
-   运行中轻量快照。
-   重载恢复、时间校准、提醒去重。

验收：running/paused Session 可恢复；恢复定位正确；异常数据有降级策略。

### Phase 6 --- Platform PoC

-   Visibility。
-   Wake Lock。
-   Media Session。
-   PWA 离线。
-   SW 更新策略。
-   iOS 音频中断观察。

验收：平台 API 不可用时仍可训练；训练中不意外切换资源版本。

### Phase 7 --- 真机与压力测试

设备： - iPhone Safari。 - iPhone 主屏幕 PWA。 - Android Chrome。 -
Android PWA。 - 桌面 Chrome。

场景： - 页面切换。 - 锁屏/休眠。 - 音频中断。 - 页面重载。 - 断网。 -
60 分钟连续运行。

## 4. 测试用例

1.  基础阶段计时。
2.  暂停 30 秒后恢复。
3.  跳过当前阶段。
4.  返回上一阶段。
5.  增加剩余时间。
6.  减少剩余时间。
7.  页面隐藏后恢复。
8.  页面重载后恢复。
9.  不重复触发过期提醒。
10. 音频中断不影响计时。
11. 离线可运行。
12. 连续运行 60 分钟无明显漂移。
13. 系统时间变化/异常时按降级策略处理。
14. IndexedDB 写入失败时前台计时仍可继续。
15. Wake Lock 被释放时训练仍可继续。

## 5. 指标与解释

目标： - 前台阶段切换误差 \< 100ms（设备实测）。 - 训练页目标 60 FPS。 -
连续 60 分钟无明显漂移。 - 首屏可交互常见网络下 \< 2
秒（完整产品阶段）。 - 核心资源尽量约 1MB（不含可选语音包）。

这些是工程验收目标，不是浏览器平台保证。后台/锁屏的计时和音频能力必须按设备记录结果，不得以单一设备结果代表所有设备。

## 6. 每阶段交付

每个 Phase 完成后，Claude Code 必须提供： 1. 已完成内容。 2.
关键实现说明。 3. 修改文件清单。 4. 实际执行的测试命令和结果。 5.
已知限制与未解决问题。 6. 下一阶段建议。

不得仅凭代码生成完成或测试未运行就声称通过。
