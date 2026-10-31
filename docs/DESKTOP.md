# Electron 桌面框架

本地桌面主进程启动同机服务后，把前端加载到 `http://127.0.0.1:4317/app`（新 Expo 前端写好之前是占位页）。`TASKHIVE_PORT` 可改端口；固定端口使前端的 localStorage 设置持续有效。Electron 独立使用 `TaskHive` 用户目录和 `persist:taskhive-local` 分区，不读写原版 Todos 的配置。

## 已复用的原版实现

原始位置均为项目根目录 `todos/desktop/`，不修改其证据副本。

| TaskHive 文件 | 原版来源与改动 |
| --- | --- |
| `src/preload/index.ts` | 原版 preload 原样复用；保留 bridge v3、导航排队、拖拽区、退出提示和全屏处理 |
| `src/main/utils/windowState.ts` | 原样复用窗口 bounds/theme 原子落盘及原版颜色 |
| `src/main/utils/quitGuard.ts`, `utils/locale.ts` | 原样复用快捷键防误退与语言选择；运行时退出文案品牌替换为 TaskHive |
| `src/main/utils/localPath.ts`, `ipc/localPath.ts` | 原样复用路径解析、可执行文件只定位不运行的处理 |
| `src/main/services/skillScan.ts`, `ipc/skillImport.ts` | 复用技能扫描/导入；仅将缺失 barrel 导入改为已恢复的窄模块 |
| `src/main/services/localImport.ts` | 保留原版目录/Git 检查，当前仅用于用户选择目录后的检查 |
| `src/main/services/downloads.ts` | 原样复用系统下载保存对话框 |
| `src/main/services/providerDiscovery.ts`, `ipc/providerDiscovery.ts` | 复用原版 IPC 请求校验与转发 |
| `packages/core/src/providerDiscovery.ts`, `providerVerify.ts` | 复用原版模型发现和提供方验证，修正导入到现有源码文件 |
| `packages/types/src/desktop.ts`, `providerHeaders.ts`, `skill-frontmatter.ts` | 复用桥接协议与纯函数；desktop 的 ModelProviderApi 类型窄化导入 |
| `src/main/windows/window.ts`, `menus/index.ts`, `ipc/index.ts` | 按原版窗口行为适配本地源、移除云升级/登录交接，保留标题栏、最小尺寸、原生菜单、双按退出 |

`packages/types/src/index.ts` 是恢复的证据源码，引用一些未恢复文件，因此应用入口**不可导入该 barrel**。`modelProvider.ts` 提取其原始 2839–2845 行；其余消费方应导入实际存在的窄模块。

## 前端复用（阶段 A 起，2026-10-31）

| TaskHive 文件 | 原版来源与改动 |
| --- | --- |
| `packages/types/src/todo.ts` | 从证据 barrel `index.ts`（行号已注释）提取 TodoPhase/阶段谓词/Todo/Build/AgentAssignment 等；core/progress、todoList 与 renderer 共用 |
| `packages/types/src/thread.ts` | 同上：CHIEF_THREAD_TITLE_MAX_CHARS 等常量 + ChiefThread 线上形状（依据 API-CONTRACTS §4） |
| `packages/types/src/avatar.ts`、`attachments.ts` | 同上：AVATAR_STYLES/DEFAULT_AVATAR_STYLE；附件 MIME/kind 表与 marker 正则（逐字保留原型安全 `own` 助手） |
| `packages/core/src/todoList.ts` | 从原版 bundle 模块 707（todos/web-beautified entry）逐行为恢复：specPreview/todoSearchMatcher/TODO_SORT_KEYS/matchPhaseFilter/recentRunAt/boardCardAt/sortTodos/filterTodos/todoPhaseCounts/resolveSelectedTodos/is*/mergedTodoDraft/mergeTodos/BULK_SUCCESS_KEY |
| `packages/core/src/{avatar,markdownExcerpt,attachments,progress}.ts` | 原样恢复源码，仅把 `@tds/types` 裸导入改写到上述窄模块（沿用 skillScan 的先例） |
| `src/renderer/components/icons.tsx` | 原版无图标库；图标为 bundle 内联 SVG path（entry 109000–111400 段），按原几何数据与默认尺寸重建 |
| `src/renderer/global.css` + `tailwind.config.js` | 设计 token 逐值取自原版 CSS 构建；字体为原版同两个 woff2 |
| `src/renderer/lib/{api,sse,store,stores,bridge}.ts` | 按原版 createApi/openReconnectingSource/Provider 数据流语义自写（含 10s stale、15s 超时、`tds-theme`/`tds-team` 存储键）；桥接类型复用 `packages/types/src/desktop.ts` |
| `src/renderer/lib/locales/{en,zh,zh-TW,ja}.json` | 原版界面文案表，由 `src/renderer/scripts/extract-locales.mjs` 从 entry bundle 模块 933–936 逐字提取（模块 937 的等待提示按原版 module 932 的方式并入 `waiting_tip`）。属于原版产品文案，非 TaskHive 原创；本地版特有文案另放 `lib/i18n-local.ts`。提取时 SHA-256：en `6eb84b2b…665d`、zh `7abf4f60…425a`、zh-TW `5bd27f5e…4762`、ja `b0ba9bf3…f555` |
| `src/renderer/lib/{i18n,relTime,phase,thinking,apiErrors,storage}.ts`、`theme/tokens.ts` | 按原版 module 931/932（语言与插值）、938（相对时间）、688（阶段颜色）、723（思考档位）、965（错误码映射表，逐项对照）、929（存储防护）、781（双主题）语义自写 |

## 执行器复用（阶段 4 起）

| TaskHive 文件 | 原版来源与改动 |
| --- | --- |
| 依赖 `@earendil-works/pi-coding-agent@1.0.0`、`@earendil-works/pi-ai@1.0.0`（npm，MIT，作者 Mario Zechner） | 原版 machine（`@todos-dev/cli@0.1.69`）锁定的同一版本；源码对照 `../todos/pi-runtime-src` |
| `src/executor/index.ts` | 按原版 machine 的 `buildStepModelRuntime`/`createSession2`/`attachStreamingSession`（`../todos/machine-beautified/machine-dist.js` ~5035/~24942/~5725）自写：内存凭据、逐步注册服务商、关闭扩展/上下文文件/提示模板，事件折叠成 machine 帧；通信改为 fork IPC |
| `src/shared/executor.ts` | 原版 machine 协议（claim/token/done/heartbeat）的本地裁剪版 |
| `packages/types/src/modelProvider.ts` 的 `fillModelDefDefaults` 等 | 从证据 barrel `index.ts:2895–2924` 原样提取 |
| `src/server/{taskRuns,workspace}.ts` | 本地自写调度与 Git 适配；参考 `../executor/src/lib/workspace.ts` 的 conversation worktree 语义。原文件依赖远程 clone/auth/fetch/reset，因此不直接移植；本地仅调用系统 Git 建立 worktree 和读取 Diff，不重置用户目录 |
| `src/renderer/components/todo/ExecutionDiff.tsx` | 直接调用已有恢复模块 `packages/core/src/diff.ts` 的 `parseDiff`，不重写 Diff 解析；原路径 `../todos/desktop/packages/core/src/diff.ts`，两者 SHA-256 均为 `ba47223390cab8b06f20fb5d71471792acdba3c53d8b592bfae91ce97f43aa29` |

## 本阶段可用能力与边界

- 本机前端、记忆窗口位置与主题、macOS 原版无边框标题栏、最小 768×600、双按 Cmd/Ctrl+Q 退出。
- 隔离 preload，关闭 renderer Node 集成和第三方导航的 bridge 权限。只有本地应用主 frame 允许调用 IPC。
- 本地路径打开/定位、技能目录扫描/读取、系统目录选择、模型提供方发现与验证、通知、角标、保存下载。
- Electron 页面自动网络请求限定为本地源；用户点击外链打开系统浏览器。模型探测从主进程按用户给定地址发出。
- 不运行原版 OTA、强制升级、支付、OAuth 或机器隧道；更新状态为 idle。
- 本地 fork 执行器用于 Chief、Todo、审核与合并冲突轮；机器登记与桌面 machine 状态已接至同一执行器，真实报告握手、活动数量与退出。未接独立 headless daemon 或原版 ~/.tds 登记。
- 文件夹检查可用；Git 托管推送尚未接入，`localImport.push` 明确失败，不调用原版托管服务。
- 退出时先中止执行器会话、等待工具进程与结果保存结束，再关闭本地服务器和存储；macOS 关闭窗口后隐藏，Dock 可重开；非 macOS 关闭最后窗口退出。

依赖：Electron；打包使用 esbuild。模型探测使用运行时原生 fetch，不新增 HTTP 库。主进程输出 `out/main/index.cjs`，preload 输出 `out/preload/index.cjs`，本地服务输出 `out/server/index.js`，前端输出 `out/renderer/`，Next 编译输出 `out/next/`。主进程从 `out/renderer` 读取前端，不依赖 `src/`。

## 独立审核接线（2026-10-31）

`src/server/taskRuns.ts` 的审核 sink、`workspace.ts` 的临时 detached 检出、`runs.ts` 的准备/清理生命周期均为本地自写适配。依据原版 `types/index.ts:1365`（只读 reviewer，原 Agent 自动修订）、`:3525`（review_requested）、`:4002`（审核选择项）和本地官方文档快照的 `/docs/ai-review`；不声称拥有原云端 sink 源码。窄模块 `packages/types/src/build.ts` 补齐 review kinds、track/rest 与系统消息字段。当前只读工具直接复用 pi SDK，不另写文件读取器。

复用来源校验：原 types barrel SHA-256 `82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282`；本轮补齐后的窄模块 `packages/types/src/build.ts` SHA-256 `754e116d3ce2d0e5a34725d9cebc33a679279075193466c35c8ee89fbb66d035`。本地窄模块含其余已恢复字段和本地类型适配，并非原文件逐字副本。

## 合并冲突接线（2026-10-31）

原版行为依据 `../todos/web-remote/llms-full.txt` 的 merging 文档与 types:1336、3815–3830；窄模块补齐 MergeStatus/parseMergeOutput，保留原行号。调度、私有 Git 检出、索引检查、候选登记与重启恢复均为本地自写；没有恢复或复制云端合并 sink。共用 createDetachedWorkspace/removeDetachedWorkspace 支持只读审核与可写合并现场；任务 Build 的长期工作树不调用移除函数。实际工具与会话继续直接使用同一 pi SDK，没有新增运行依赖。

## 本地机器登记接线（2026-10-31）

`src/server/machines.ts` 为本地自写登记/选择/状态适配；`runs.ts` 提供状态读取/订阅与真实 IPC ready 握手。原版 desktop/main/machine/index.ts 依赖原服务器、~/.tds 与 CLI daemon 锁，不能直接用于本地服务，故不复制该模块或触碰其配置。main 继续通过白名单 IPC，向固定本地 origin 请求登记状态并推送给 renderer；不把 SQLite 或任意 URL 暴露给前端。继承既有退出中止与等待工具清理流程。

原始 types/index.ts SHA-256 `82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282`；新窄投影 packages/types/src/machine.ts SHA-256 `3db38e562b16bc95b916ab3d73f40dd0614820c8596d8c9642be12fb48f81b99`，基于 :403–475、:4670–4711 裁剪并带本地运行状态字段，不是逐字副本。界面仍用现有 Card/ListRow/机器选择器，新增文字集中于 i18n-local，不改变原版文案表。

## 问答卡接线（2026-10-31）

packages/types/src/question.ts 基于 types/index.ts:2092–2100、2490–2505、3442、3487–3495 和 web module 729 的共享行为，原 barrel SHA-256 仍为 82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282；新窄模块 SHA-256 为 db114cfd8d20a793567e71bee8394fca7b71cdb0d42c824c3949e0e2de34d61e。类型/引用函数按证据提取，格式化/选择助手按构建行为重建，并非恢复原 TSX。

questions.ts、QuestionCard.tsx 为自写本地适配；DocumentCard.tsx 从原 BuildConversation 现有实现抽出供 Chief 共用，不复制另一套卡片。执行器继续复用 @earendil-works/pi-agent-core 1.0.0 已有的 terminate/sequential 结果与 abort 控制，不重写 agent loop、等待调度或模型 SDK。ask_user 的成功结果通过现有 IPC remote tools 返回 endTurn，停止发生在工具执行完成之后，用户答案开启新的 pi 轮次。未增加依赖或改变 Electron/preload 权限。
