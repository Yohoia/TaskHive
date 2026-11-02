# TaskHive 本地复刻计划

首次制定：2026-10-30；前端重写决定：2026-10-31；状态对齐：2026-11-02。参照基线：主机 Todos 0.1.23，随包 Web build `1d22ce31f356e5dc91ba14d759c8d326`。

## 目标与边界

在本目录构建标准 Electron 桌面项目：本地启动服务端、持久化数据、无需 Todos 账号与订阅。前端用原版同一技术栈自行编写，页面、排版、主题、字体、图标、导航与交互以原版为参照。应用本身不收费；用户自行配置的模型服务仍可能由提供方收费。付费云模型、云机器、Stripe、Todos 托管 Git、云端 OAuth 和 OTA 不接入。

原版前端只有 Expo 导出的压缩构建，没有 TSX 源码，无法修改后重新打包，所以前端重写。2026-10-31 起项目内不再保留原版构建副本，避免与新代码混淆；当前 43 个路由已由自写 TSX 页面覆盖，真实 pi 执行、Git worktree、定时与 MCP 注入已接通。页面渲染、能力实现和验收范围分别记录，不能将界面存在或配置保存称为执行能力完成。

## 证据与技术栈

- `../todos/desktop/src`：Electron main/preload 原始 TypeScript，可以直接复用。
- `../todos/web`：原版 Expo Router / React Native Web 的 Metro 构建，只作参照：从 `_expo/static/css` 取 CSS 变量作设计 token，字体与图标按需取用。不整体复制进本项目。
- `../todos/web-beautified`：构建代码的可读副本，用于查页面结构、样式数值、交互逻辑和接口调用。不能声称已恢复原始 TSX。
- 新前端与原版一致的不只是技术栈（Expo + Expo Router + React Native Web + NativeWind，React 19.2.3），图标与字体也以原版为准：已核实原版图标是 bundle 内联 SVG path，没有独立图标库；本地按几何数据重建，复用同样的 Inter 与 JetBrains Mono 字体文件。原版 Expo 等精确依赖版本未全部恢复，本地采用 Expo SDK 57 及兼容依赖，具体范围见两份 package.json、实际版本见 lockfile。
- `../todos/web-remote/next-chunks`：Next.js 云端页面构建；本地服务端沿用 Next.js + Node.js / TypeScript，云端服务端实现与原数据库技术尚未取得，不能声称后端源码或版本完全一致。
- `../todos/desktop/packages`、`../todos/pi-runtime-src`、`../executor/src`：按依赖闭包复用；当前使用 pi 1.0.0 npm 运行时，并以恢复资料核对调用方式。

## 项目结构

```text
taskhive/
  src/main/                  Electron main 进程
    index.ts                 生命周期、启动本地服务、网络限制
    ipc/                     ipcMain 处理器（只做参数校验和转发）
    menus/                   原生菜单
    services/                主进程能力实现（导入、下载、技能扫描、模型探测）
    utils/                   无副作用的工具（路径、语言、窗口状态、退出保护）
    windows/                 BrowserWindow 创建与行为
  src/preload/               contextBridge 白名单桥接（window.__TDS_DESKTOP__）
  src/renderer/              前端（独立 npm 包，Expo SDK 57 工程），全部前端文件只放这里
    app/                     Expo Router 路由（43 个页面 + _layout.tsx）
    components/              可复用组件（AppDrawer/Sidebar/PageShell/icons/Providers/ErrorBoundary）
    lib/                     API 客户端、SSE、桌面桥接、轻量 store、i18n 运行时
      locales/               原版界面文案表（extract-locales.mjs 生成，见 DESKTOP.md）
    theme/                   设计 token（从原版 CSS 变量提取）
    scripts/                 前端构建辅助（mount-at-app.mjs、extract-locales.mjs）
    public/                  静态资源原样进导出根（favicon、fonts/ 两个原版 woff2）
    （package.json/app.json/tsconfig/babel/metro/tailwind/global.css 为工程配置）
  src/server/                本地回环服务：api.ts、runs.ts（会话调度）、taskRuns.ts（任务闭环）、taskQueue.ts（持久排队与有限安全重试）、followups.ts（Chief 关注/只读汇报/本地通知）、todos.ts（建/改 todo）、chiefTools.ts（Chief 团队工具）、machines.ts（本机登记/选择/状态）、questions.ts（问答卡/回答校验）、steering.ts（插话队列）、schedules.ts（定时）、memory.ts（记忆）、attachments.ts（附件）、cards.ts（确认/输入卡）、restore.ts（检查点回退）、backup.ts/backupFormat.ts（加密备份恢复）、workspace.ts（本机 Git）、repository.ts（只读仓库浏览）、store.ts、renderer.ts、index.ts、cli.ts
    next/                    Next.js 项目（只放 pages/api 与配置）
  src/executor/              本地执行器（服务端 fork 的子 Node 进程，内嵌 pi 运行时）
  src/shared/                main / preload / server / executor 共用的协议与常量
  packages/core/             恢复的共享逻辑（按窄模块导入）
  packages/types/            恢复的类型定义（index.ts 只作证据，禁止导入）
  scripts/                   构建与本机打包（build.mjs、package.mjs）、原版参照、会话续接脚本
  tests/unit/                存储单元测试
  tests/integration/         API 集成测试
  tests/e2e/                 Electron 启动与全路由冒烟测试
  docs/                      计划、源码审计、契约、验收记录；截图放 docs/screenshots/
  out/                       构建产物（不提交）
    main/ preload/ server/ executor/   esbuild 输出
    renderer/                新前端的 Expo Web 导出（挂载在 /app）
    next/                    Next 编译产物（distDir）
  release/                   打包阶段的安装包（不提交）
```

Electron 组织约定：`package.json.main` 始终指向 `out/main/index.cjs`；运行时只从 `out/` 读取代码与前端资源，不依赖 `src/` 存在，方便打包。窗口创建只在 main，Node 能力只经 preload 白名单桥接；renderer 保持 `nodeIntegration:false`、`contextIsolation:true`、sandbox 开启。用户数据只进入 Electron `userData`（单独运行 `npm run server` 时默认 `.data/`，已忽略），不写入源码或 `out/`。`out/`、安装包和本地测试数据属于生成/运行内容，必须忽略；原始取证资料（`../todos`、`../executor`）与源码工程分开保留。当前用 electron-builder 输出 macOS arm64 目录包，ad-hoc 签名、不用 asar，已验证包内运行；未做 Intel、Windows、Linux、Developer ID 公证、升级与卸载验收，不以开发模式可启动代替其他平台验收。

## 实施顺序与验收

### 1. 阅读与建模（已完成）

阅读四份整理文档、官方汇总文档；建立来源审计、全部路由、请求/响应契约。区分源代码事实、推断和缺失部分。产物：本计划、SOURCE-AUDIT、API-CONTRACTS。

### 2. 桌面框架（已完成）

复用 preload 类型协议和桌面窗口交互。renderer 自动网络请求限定本地 origin；模型请求与授权的远程 MCP 由本地执行器发往配置的服务，模型探测走主进程。禁止未经配置向 Todos、统计服务或更新服务器发请求。

验收：Electron 启动自己的回环服务，桌面桥接可用，前端未构建时显示占位页。

### 2a. 重写前端（A–D 已完成）

在 `src/renderer` 搭建 Expo 工程，`expo export --platform web` 输出到 `out/renderer`，由本地服务挂到 `/app`。分阶段：

1. 工程与布局：Expo Router + NativeWind，从原版 CSS 提取颜色、字体、间距 token，做出侧边栏、标题栏留白与整体布局，接入 API 客户端与 SSE。
2. 资源与设置类页面：项目、agent、成员、模型服务、密钥、技能、连接、机器、用量、设置、团队。
3. 首页工作台与 todo 详情（对话、计划、diff）。
4. Chief 对话、收件箱、文档、diff 预览、定时任务及其余页面。

付费、升级、云机器、GitHub App 等页面按本地语义写：说明本地版不提供，不出现付费解锁前置条件；不接入统计脚本。

验收：`npm run test:routes` 覆盖的 43 个路由全部渲染，无错误边界页；每阶段与原版页面并排对照布局和交互。

### 3. 本地数据与管理接口（已完成）

无云端登录，初始本地用户与团队。使用本地 SQLite 持久化；先提供项目、Todo、agent、provider、secret、skill、connection、schedule 等数据管理契约与 SSE。删除和修改必须真实保存，不能用空成功响应掩盖未实现功能。未知接口明确 501，缺失资源 404。

验收：API 数据跨重启保存；项目/任务等核心 CRUD 集成测试；页面没有因响应结构错误而崩溃；无付费依赖。

### 4. 本地执行闭环（核心范围已完成）

优先接入已有 pi、machine 和 executor 能力；先连通一个用户自配模型，再实现任务队列、计划确认、执行、事件流、Diff、审查、合并。Git 隔离工作区、运行取消与失败恢复必须真实验证。不能运行未经配置的模型，也不能伪造 agent 回复。

- 里程碑 1：Chief 真实 pi 会话、流式输出、停止、历史和用量，已实现。
- 里程碑 2：单个 Todo 的本机仓库绑定、独立工作树、只读规划、确认后执行、工具日志、计划文档、真实 Diff/快照、继续修改与完成，已实现。停止和中断重启保留文件，失败后可新建一次运行；验证范围见 VALIDATION.md。
- Chief 团队工具：核心集合已实现，含 run_review（见 VALIDATION.md）。
- 独立 AI 审核：计划/代码只读审核、意见入对话、原 Agent 自动修订和停止/失败恢复已实现。合并时自动解决冲突也已实现：独立工作树解决后生成新版 Diff，停回人工审阅，再次确认才落地；支持停止/丢弃、失败重试与中断恢复。本地机器登记已实现：真实执行器在线状态、活动任务、机器选择、任务开关与移除/重启恢复。问答卡已实现：计划/执行和 Chief 的结构化提问、单选/多选/自填、回答后继续、撤回与历史保护。执行中途插话已实现：排队、撤回、中断 bash、轮次结束保留 held 消息。
- 批量启动接口、Chief 批量工具、持久等待队列、共享并发控制与有限安全重试已实现。默认并发 4、自动重试关闭，可在设置中调整；只恢复尚未执行的队列任务，不自动重放中断轮次。定时和 MCP 已在阶段 5 接通；托管推送不在当前本地版范围。

### 5. 扩展与本机打包（主要本地功能已实现）

已实现定时触发、默认技能/MCP/密钥注入、Agent 记忆、附件、本地 Git 导入与浏览、七类删除确认卡、核心输入卡、Build 与 Chief 检查点回退、加密备份恢复、Chief 任务关注/只读自动汇报/本地通知、macOS arm64 本机打包。计划/变更文档和 Diff 已在阶段 4 接入。

剩余：更多输入卡动作与预览能力、独立定时唤醒与邮件/远程推送；其他厂商/模型、私有 MCP/OAuth 与真实编码行为的联调，以及其他平台、升级卸载验证。云端登录、支付、托管 Git 推送、云机器、OAuth 和 OTA 仍在排除范围。

最新运行基线为 2026-11-02：33/33 项测试、两项类型检查及完整构建通过，新增 Chief 章程与独立压缩模型的执行回归。此前的 43/43 路由路径/DOM/API 检查、桌面任务流程、包内执行及恢复记录继续保留；本轮不将它们改写为新跑结果。具体证据、包内复验与未验证项以 [VALIDATION.md](VALIDATION.md) 为准。DeepSeek `deepseek-flash` + 公共 DeepWiki 的开发服务与打包版 live 验收已通过，脚本不纳入默认测试；本轮未新增真实厂商调用。

## 下一阶段与完成判定（2026-11-02 执行接线完成后）

- **已补齐接线**：Chief 章程在下一轮注入系统提示，独立压缩模型进入 pi 实际摘要调用；已验证旧主题更新、重启、摘要续接、模型切换/默认、故障回退、取消和按模型计量。
- **后续本地能力**：独立定时唤醒（set_wake）、任务主动联系 Chief（message_chief）、主题简报、核对清单、其余输入卡、附件标注/Office 预览/PDF 文本提取、工作树清理及只读审核的终端验证。
- **已实现但待验收**：OS 系统通知横幅与权限、更多真实模型/私有 MCP、跨平台及升级卸载。DeepSeek + 公共 DeepWiki 仅验证了只读规划，不能代表所有厂商的真实编码/审核/合并均已联调。
- **当前排除**：托管 Git 推送/PR、云登录与云机器、支付、OAuth 和 OTA。除非用户改变范围，不把它们排为本地版必交付任务。

当前多 Agent 支持是按规划/执行/审核/Chief 角色配置与多 Todo 并发，运行时为 pi；不宣称已经实现任意外部 CLI 或同一轮中的多 Agent 自治编排。完整缺口分类与证据以 [VALIDATION.md](VALIDATION.md) 为准。

## 强制开发规则

1. 每项工作先搜索恢复的源码、共享模块、运行时和现有依赖；能复用则直接复用，不重复实现工具、模型 SDK、Diff、Markdown 或 Git 功能。新前端的 UI 组件在 `src/renderer/components` 只实现一次，页面间共用。
2. 前端代码自己写成 TSX，不把原版压缩/美化后的 JS 复制进 `src/renderer`。原版构建只用于查结构、样式数值和交互；可直接复用的是从 source map 还原的原始 TS（`packages/core`、`packages/types`）。
3. 不将 Metro 构建美化结果标成原始源码，不编造不存在的后端实现。缺失接口按已观察契约补建，记录依据。
4. main 负责系统能力，preload 只暴露白名单桥接，renderer 不获得 Node 权限，server 只监听 `127.0.0.1`。本地写入校验 Origin/Host，默认不开放局域网。
5. 用户数据写入独立数据目录，不写进应用资源或原版提取目录；配置密钥不进入日志或源码。支持指定数据目录以隔离测试。
6. 原版付费和云能力不通过伪造订阅接入；本地替代能力使用明确的本地权限策略，禁用支付与遥测模块。
7. 状态变更接口必须事务持久化并通知前端。未实现功能明确告知，不用演示回复冒充真实执行。
8. 按来源保留注释与第三方许可。复用清单记录原路径、目标路径、SHA-256 和修改说明；不把第三方代码归为原创。
9. 每次改动运行对应类型/构建检查；涉及存储和契约运行集成验证；涉及 UI 使用实际浏览器或 Electron 逐页检查。验收文档写明范围和缺口，不能宣称未验证的 1:1。
10. 页面出错先查接口和数据契约（API-CONTRACTS.md），再改页面；共用视觉与功能逻辑只保留一处实现。
11. 每次扩展都检查是否符合上述 Electron 进程边界和目录约定；新文件放入其唯一职责目录，临时脚本不得留在项目根目录。若 Electron/Node ABI、asar 路径或资源定位改变，必须运行桌面启动与安装包冒烟测试。

12. 本项目仅供个人本机学习使用：不推送到公开仓库，不打包分发，不对外提供服务，不商用。复用的原版代码与资源保留来源标注（文件头注释、DESKTOP.md 复用表），不移除原版版权信息。
13. 文件按上面的目录树放置：前端文件只进 `src/renderer/`（Expo 工程，静态资源进 `src/renderer/public/`），服务端代码不内联前端资源；测试按 unit / integration / e2e 分目录；构建产物只进 `out/`；文档截图进 `docs/screenshots/`。新增目录前先更新本目录树。

## 完成记录

本文件先于服务实现建立。实际完成情况与尚未实现项记入 `VALIDATION.md`，不得用计划替代验收结果。
