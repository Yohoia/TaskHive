# Electron 桌面框架

更新于 2026-11-02。本次为文档核对，运行验收沿用上一轮记录；配置保存、实际执行与 OS 投递分别说明。

本地桌面主进程启动同机服务后，把自写 Expo 前端加载到 `http://127.0.0.1:4317/app`，当前已有 43 个路由页面。`TASKHIVE_PORT` 可改端口；固定端口使前端的 localStorage 设置持续有效。Electron 独立使用 `TaskHive` 用户目录和 `persist:taskhive-local` 分区，不读写原版 Todos 的配置。

## Chief 关注与本地通知（2026-11-02）

`packages/types/src/watch.ts` 提取原版 types/index.ts:2297–2340 的事件名与确定性关注 ID。`src/server/followups.ts` 是自写本地调度：按当前数据目录共享，SQLite 保存 todo-watches、followup-cursors、followup-events、notifications；500ms 轮询并在关闭时先停服务，恢复期间遵守备份写入阻止规则。原版原始后端不可得，不声称复用了云端 watch drain。

窄模块来源为 `../todos/desktop/packages/types/src/index.ts:2328–2335`，原 barrel SHA-256 `82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282`，本地 `watch.ts` SHA-256 `c81d7455322a2305f191bbce0229b153a83f31ba9f9f96a61cc0202135a4f5b1`；仅提取事件常量、类型与确定性 ID，追加来源注释，没有恢复原云端调度实现。

自动 Chief 汇报复用 pi 会话，但只注入读取团队状态的工具，并以 reportOnly 阻止通用附件能力；不注入 MCP、密钥或变更工具。发出前记录 claimed，重启不自动重放不确定轮次，原主题消息/通知仍保留。普通用户发起的 Chief 轮次保留原工具权限。

前端复用 Chief 关注页、现有侧栏未读标记和通知设置；新增 `components/settings/LocalNotifications.tsx`。通知正文复用原版 `packages/core/src/markdownExcerpt.ts`，系统通知复用现有白名单 `DesktopBridge.notify`，未引入新 IPC 或 Node 权限。本机包已重建并通过签名检查，包内重启后保留关注/通知并继续只读汇报的测试通过。系统横幅依赖 OS 权限；测试关闭 push，只验本地记录、界面及跳转，不冒充 OS 投递成功。未实现邮件、云推送、应用关闭后的提醒或定时唤醒。

## 本地持久任务队列（2026-11-01）

`src/server/taskQueue.ts` 是本地新增模块，使用现有 SQLite 集合和执行器状态订阅；未恢复或复制原版远程调度后端。退避间隔 2/4/8 秒参照原材料 machine 的 `retry.ts`，有限重试的边界由本地实现定义。配置保存在 `local-runtime/queue-settings`，队列在 `task-queue`。

服务启动恢复等待记录，退出先停定时器和队列再结束执行器；只恢复未发出的轮次，已开始的中断轮次保留失败。工作树准备支持核对原路径和分支后复用；不会重置已有文件。并发计入 Chief、已领取的准备工作、任务轮次与合并保留位，等待不占位。默认全局 4、重试 0；本机登记上限与全局取较小值。本地单服务调度，不提供多进程分布式租约。

界面共用 `settings/TaskQueueSettings.tsx`、`todo/QueueNotice.tsx`，机器页增加并发设置。测试入口为 `tests/integration/task-queue.test.mjs` 和任务桌面流程中的队列检查，本机包已重建，签名检查及 `tests/e2e/smoke-packaged.mjs` 的退出重启/队列保留/计划关口通过；详细结果见 [VALIDATION.md](VALIDATION.md)。

## HTTP MCP 联调与停止（2026-11-01）

继续使用 pi 随包的 `@earendil-works/pi-mcp`，不新增或改写 MCP 库。`src/executor/mcp.ts` 的本地传输适配只在清理时等待在途取消通知（最多 1 秒），避免先关闭 HTTP 连接丢掉通知；`index.ts` 把准备阶段停止信号传给工具发现。HTTP JSON/SSE、会话/协议头、分页、认证、错误与停止的回归在 `tests/integration/mcp-http.test.mjs`。

`tests/e2e/smoke-live.mjs` 是主动运行的联网验收，使用所选现有模型配置快照和隔离临时项目。开发服务与实际本机包都已用 DeepSeek `deepseek-flash` 调用公共 DeepWiki、生成计划并停在确认。包内模式清除开发执行器入口覆盖，确认实际包内 pi/MCP 依赖正常。脚本会使用真实厂商额度，不加入默认测试，参数与边界见 README/VALIDATION。签名检查通过。

## 配置与执行接线的边界

当前可保存多个 Agent 并分别用于规划/执行/审核/Chief，实际运行时只有 pi；外部 CLI 与可选工具授权的实际工具尚未接入。`chiefs.charter` 已进入 Chief 系统提示，`chiefs.compactionModel` 已下发 pi 的压缩钩子；修改在下一次新 Chief 轮次生效，含既有主题与自动汇报。摘要模型故障回退主模型，停止会取消摘要；自动汇报仍只提供只读工具。待办分类见 [VALIDATION.md](VALIDATION.md)。

## 已复用的原版实现

原始位置均为项目根目录 `todos/desktop/`，不修改其证据副本。

| TaskHive 文件 | 原版来源与改动 |
| --- | --- |
| `src/preload/index.ts` | 原版 preload 原样复用；保留 bridge v3、导航排队、拖拽区、退出提示和全屏处理 |
| `src/main/utils/windowState.ts` | 原样复用窗口 bounds/theme 原子落盘及原版颜色 |
| `src/main/utils/quitGuard.ts`, `utils/locale.ts` | 原样复用快捷键防误退与语言选择；运行时退出文案品牌替换为 TaskHive |
| `src/main/utils/localPath.ts`, `ipc/localPath.ts` | 原样复用路径解析、可执行文件只定位不运行的处理 |
| `src/main/services/skillScan.ts`, `ipc/skillImport.ts` | 复用技能扫描/导入；仅将缺失 barrel 导入改为已恢复的窄模块 |
| `src/main/services/localImport.ts` | 原版 `todos/desktop/src/main/localImport.ts` 逐字复用（内容一致）。新建项目「导入本地文件夹」用其 `inspectFolder` 读取所选目录（IPC 在 `services/localServices.ts`）；`importFolder`（推送到托管仓库）未调用，`localImport.push` 明确失败 |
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
| `packages/types/src/memory.ts` | 从证据 barrel 提取 Agent 记忆常量、`AgentMemoryEntry`、`ProjectCommit`、`summarizeMemoryOps`（行号已注释）；服务端 `memory.ts` 与 renderer `lib/memory.ts` 共用 |
| `packages/types/src/attachments.ts`（阶段 5 追加） | 从证据 barrel 提取 IMAGE_ACCEPT/ATTACHMENT_ACCEPT、attachmentPreview、resolveUploadMimeType、两档上限与 maxBytesForExt、ATTACHMENT_KEY_RE、DOWNLOAD_GRANT_TTL_SECONDS（index.ts:3236–3381，行号已注释）；上传压缩三参数取自 entry 模块 ~71956 |
| `src/renderer/lib/attachments.ts`、`components/attachments/*` | 按原版模块 1117（上传与压缩）、1170–1172（输入框附件、选择文件、粘贴/拖放）、1209/1211（附件条与元数据行）、1210（预览缓存）、1252（查看器）的行为自写，未拷贝 bundle 代码；附件图标几何取自模块 962。直接调用已恢复的 `packages/core/src/attachments.ts` |
| `packages/types/src/cards.ts`、`restore.ts`（阶段 5） | 从证据 barrel 提取确认/输入卡载荷与解析、密钥上限（index.ts:2508–2646、2811–2815）、canRestoreInPhase 与 RestoreCheckpoint（1464–1467、1941–2027），行号已注释；restoreAnchors/versionRestorePoint 为重建。服务端 `cards.ts`/`restore.ts` 与 renderer 共用 |
| `src/renderer/components/todo/ChiefCards.tsx`、BuildConversation/BuildArtifact 的恢复控件 | 按原版模块 1398（ConfirmCard）、1401（InputCard）、1614 恢复按钮、1441 版本菜单的行为自写，未拷贝 bundle 代码；RestoreIcon 几何取自 entry:108895。物理回退复用 executor workspace.ts:729 的 `reset --hard` + `clean -fd` 与 machine truncateSessionFile 的截断规则（本地重写，非原样复用） |
| `src/renderer/lib/memory.ts`、`components/memory/*` | 按原版模块 748（筛选排序）、751（行 diff + 词级标记）、1395（记忆标签）与通知行的行为自写，未拷贝 bundle 代码 |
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
| `src/executor/index.ts` | 按原版 machine 的 `buildStepModelRuntime`/`createSession2`/`attachStreamingSession`（`../todos/machine-beautified/machine-dist.js` ~5035/~24942/~5725）自写：内存凭据、逐步注册服务商、关闭扩展/上下文文件/提示模板，事件折叠成 machine 帧；通信改为 fork IPC。阶段 5 起按 runStep ~25120–25188 加入技能、连接与密钥（bash `spawnHook`） |
| `src/executor/compaction.ts` | 参考原版 machine 的 `compactionTrimExtension`（`machine-dist.js:5176–5237`）自写模型/凭据适配，通过本程序内置的 `session_before_compact` 扩展直接调用已安装 pi 1.0.0 的 `compact()`；分段、摘要生成、重试与检查点继续由 pi 负责，没有复制摘要算法。外部/项目扩展仍关闭；未实现原版额外消息裁剪策略 |
| `src/executor/skills.ts` | 按原版 `src/lib/skillCache.ts`、`sessionSkills.ts`（machine-dist.js ~4306–4407、~5534–5550）重写：materializeSkills/chmodTree/removeTree/repoSkillDirs/mergeSessionSkills。改动：文件内容随步骤内联而非签名下载；目录按步骤存放、结束即删，不做 7 天缓存 |
| `src/executor/mcp.ts` | 按原版 `src/lib/mcpTools.ts`、`mcpSpawn.ts`（machine-dist.js ~4827–5010）重写：mcpToolName/connectMcpServers/mcpToolDefinitions/makeMcpTool/closeMcpConnections，工具名、超时（15 s/60 s）、警告与结果文字照原版。改动：原版用 `@modelcontextprotocol/sdk`（machine 依赖 ^1.29.0，取证副本 1.32.2）的 Client；本地改用 pi 1.0.0 已带的 `@earendil-works/pi-mcp@1.0.0`（`McpClient`/`StdioTransport`/`StreamableHttpTransport`），stdio 基础环境照 SDK 的 `getDefaultEnvironment` 白名单；未实现 desktop 独占租约 |
| 依赖 `@earendil-works/pi-mcp@1.0.0`（MIT） | 不是新增依赖：它是 pi-coding-agent 1.0.0 的依赖，安装在 `node_modules/@earendil-works/pi-coding-agent/node_modules/` 下（未提升）。执行器从 pi-coding-agent 的位置解析它；`tsconfig.json` 的 `paths` 指向其类型声明 |
| `src/executor/attachments.ts`、`src/server/attachments.ts` | 按原版 machine `src/lib/images.ts`（downloadImages/saveImages/withImageFiles，machine-dist.js ~6054–6098）与 pi 提示调用（~25270/25327）自写：图片作 pi 图片内容，文档复制到对话目录；纯文本模型的占位由 pi 自身完成（pi-ai transform-messages.ts）。服务端路由按原版 UploadTarget/legacy 上传/预览/原始文件契约以本地目录实现 |
| `src/shared/executor.ts` | 原版 machine 协议（claim/token/done/heartbeat）的本地裁剪版 |
| `packages/types/src/modelProvider.ts` 的 `fillModelDefDefaults` 等 | 从证据 barrel `index.ts:2895–2924` 原样提取 |
| `src/server/{taskRuns,workspace}.ts` | 本地自写调度与 Git 适配；参考 `../executor/src/lib/workspace.ts` 的 conversation worktree 语义。原文件依赖远程 clone/auth/fetch/reset，因此不直接移植；本地仅调用系统 Git 建立 worktree 和读取 Diff，不重置用户目录 |
| `src/server/repository.ts`、`packages/types/src/repository.ts` | 仓库浏览接口自写（原版托管 Git 服务端未取得）；线上形状从证据 barrel `index.ts:1235–1254、1636–1666` 提取。符号链接约束直接用 Git 自带的 `cat-file --follow-symlinks`，不另写路径解析 |
| `src/renderer/components/repository/*`、`lib/repository.ts` | 按原版 entry 模块 1487/1490/1491/1492（文件页）、1417/1415/1381/1369/1418/1419（文件源、预览类型、token、下载）、1150/1145（导入面板与来源单选）自写，未复制 bundle 代码；图标 gitBranch/download/folderOpen/back/forward 按原几何数据补入 `icons.tsx` |
| `src/renderer/components/todo/ExecutionDiff.tsx` | 直接调用已有恢复模块 `packages/core/src/diff.ts` 的 `parseDiff`，不重写 Diff 解析；原路径 `../todos/desktop/packages/core/src/diff.ts`，两者 SHA-256 均为 `ba47223390cab8b06f20fb5d71471792acdba3c53d8b592bfae91ce97f43aa29` |

## 数据备份与恢复的主进程接线（阶段 5，TaskHive 独有）

原版没有用户可见的备份，这部分没有原版来源。`src/main/index.ts` 在本地服务启动后设置 `globalThis.__taskhiveRelaunch = () => { app.relaunch(); app.quit() }`：服务端暂存恢复后调用它，`before-quit` 照常先关闭本地服务与存储，新进程在打开存储前完成目录替换（`src/server/backup.ts`）。未新增 preload bridge 方法；备份文件的保存仍走原样复用的 `services/downloads.ts` 保存对话框，恢复文件的选择用页面里的普通文件输入。加密只用 Node 内置的 `crypto`/`zlib`/`node:sqlite`，没有新增依赖。

## 打包（阶段 5）

`npm run package` → `scripts/package.mjs`：完整构建后调用 electron-builder 26.17.0（开发依赖，配置在 package.json 的 `build` 字段），使用 [Figma 导出的 TaskHive.icns](../assets/macos/TaskHive.icns) 并输出 `release/mac-arm64/TaskHive.app`。原版 Todos.app 同样由 electron-builder 打包（包内 `app-update.yml` 与 `ElectronAsarIntegrity`）；本地版不使用原版的 Bundle ID、图标、签名身份和更新源，只做 ad-hoc 签名供本机使用。

图标源自 [Figma 的 `Size=1024` 图层](https://www.figma.com/design/y1q5HC6vA409tJqhTWmkz0/TaskHive?node-id=46-2539)。导出的 SVG 包含外部画布；本地图标只保留 `Size=1024` 图组及其渐变和阴影定义，让圆角底板之外保持透明。

## 当前桌面能力与边界

- 本机前端、记忆窗口位置与主题、macOS 原版无边框标题栏、最小 768×600、双按 Cmd/Ctrl+Q 退出。
- 隔离 preload，关闭 renderer Node 集成和第三方导航的 bridge 权限。只有本地应用主 frame 允许调用 IPC。
- 本地路径打开/定位、技能目录扫描/读取、系统目录选择、模型提供方发现与验证、通知、角标、保存下载。
- Electron 页面自动网络请求限定为本地源；用户点击外链打开系统浏览器。模型探测从主进程按用户给定地址发出。
- 不运行原版 OTA、强制升级、支付、OAuth 或机器隧道；更新状态为 idle。
- 本地 fork 执行器用于 Chief、Todo、审核与合并冲突轮；机器登记与桌面 machine 状态已接至同一执行器，真实报告握手、活动数量与退出。未接独立 headless daemon 或原版 ~/.tds 登记。
- 文件夹检查可用；Git 托管推送尚未接入，`localImport.push` 明确失败，不调用原版托管服务。
- 退出时先停止关注、定时与任务队列派发，再终止执行器并等待工具清理及已在进行的结果写入，最后关闭服务和存储。已开始而被中断的轮次重启后标为失败，未派发队列另行保留；macOS 关闭窗口后隐藏，Dock 可重开，后台任务/关注服务继续运行；Cmd+Q 真正退出后不再调度。非 macOS 关闭最后窗口退出。

依赖：Electron；代码构建使用 esbuild、Expo export 和 Next build，应用打包使用 electron-builder。模型探测使用运行时原生 fetch，不新增 HTTP 库。主进程输出 `out/main/index.cjs`，preload 输出 `out/preload/index.cjs`，本地服务输出 `out/server/index.js`，前端输出 `out/renderer/`，Next 编译输出 `out/next/`，生产启动配置在 `out/next-app/`。主进程从 `out/renderer` 读取前端，不依赖 `src/`。

## 独立审核接线（2026-10-31）

`src/server/taskRuns.ts` 的审核 sink、`workspace.ts` 的临时 detached 检出、`runs.ts` 的准备/清理生命周期均为本地自写适配。依据原版 `types/index.ts:1365`（只读 reviewer，原 Agent 自动修订）、`:3525`（review_requested）、`:4002`（审核选择项）和本地官方文档快照的 `/docs/ai-review`；不声称拥有原云端 sink 源码。窄模块 `packages/types/src/build.ts` 补齐 review kinds、track/rest 与系统消息字段。当前只读工具直接复用 pi SDK，不另写文件读取器。

复用来源校验：原 types barrel SHA-256 `82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282`；2026-11-01 当前窄模块 `packages/types/src/build.ts` SHA-256 `da2c3665f652db96ea61da7a4fe32b382dbd8bc9c6a665105ae3c763a36dadf0`（已含后续阶段 5 字段）。本地窄模块含其余已恢复字段和本地类型适配，并非原文件逐字副本。

## 合并冲突接线（2026-10-31）

原版行为依据 `../todos/web-remote/llms-full.txt` 的 merging 文档与 types:1336、3815–3830；窄模块补齐 MergeStatus/parseMergeOutput，保留原行号。调度、私有 Git 检出、索引检查、候选登记与重启恢复均为本地自写；没有恢复或复制云端合并 sink。共用 createDetachedWorkspace/removeDetachedWorkspace 支持只读审核与可写合并现场；任务 Build 的长期工作树不调用移除函数。实际工具与会话继续直接使用同一 pi SDK，没有新增运行依赖。

## 本地机器登记接线（2026-10-31）

`src/server/machines.ts` 为本地自写登记/选择/状态适配；`runs.ts` 提供状态读取/订阅与真实 IPC ready 握手。原版 desktop/main/machine/index.ts 依赖原服务器、~/.tds 与 CLI daemon 锁，不能直接用于本地服务，故不复制该模块或触碰其配置。main 继续通过白名单 IPC，向固定本地 origin 请求登记状态并推送给 renderer；不把 SQLite 或任意 URL 暴露给前端。继承既有退出中止与等待工具清理流程。

原始 types/index.ts SHA-256 `82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282`；新窄投影 packages/types/src/machine.ts SHA-256 `3db38e562b16bc95b916ab3d73f40dd0614820c8596d8c9642be12fb48f81b99`，基于 :403–475、:4670–4711 裁剪并带本地运行状态字段，不是逐字副本。界面仍用现有 Card/ListRow/机器选择器，新增文字集中于 i18n-local，不改变原版文案表。

## 问答卡接线（2026-10-31）

packages/types/src/question.ts 基于 types/index.ts:2092–2100、2490–2505、3442、3487–3495 和 web module 729 的共享行为，原 barrel SHA-256 仍为 82e0d2996bc29a1dd16e14a1847d3ca0dab7b487a5d9645ef9a87d271ea12282；新窄模块 SHA-256 为 db114cfd8d20a793567e71bee8394fca7b71cdb0d42c824c3949e0e2de34d61e。类型/引用函数按证据提取，格式化/选择助手按构建行为重建，并非恢复原 TSX。

questions.ts、QuestionCard.tsx 为自写本地适配；DocumentCard.tsx 从原 BuildConversation 现有实现抽出供 Chief 共用，不复制另一套卡片。执行器继续复用 @earendil-works/pi-agent-core 1.0.0 已有的 terminate/sequential 结果与 abort 控制，不重写 agent loop、等待调度或模型 SDK。ask_user 的成功结果通过现有 IPC remote tools 返回 endTurn，停止发生在工具执行完成之后，用户答案开启新的 pi 轮次。未增加依赖或改变 Electron/preload 权限。

## 启动、数据目录与包内运行

- 产品根目录分别运行 `npm install`、`npm --prefix src/renderer install`；`npm run dev` 构建后启动，`npm start` 只启动已有构建。缺少 renderer 依赖时构建脚本只拷贝 public 资源，不能视为可用的前端构建。
- 默认端口 4317；桌面开发版与打包版使用相同应用名、单实例锁、数据位置与端口，需先退出另一实例。用 `TASKHIVE_PORT` 改端口，`TASKHIVE_USER_DATA` 隔离整个 Electron 用户目录，`TASKHIVE_DATA_DIR` 可单独指定服务数据目录。
- macOS 默认 Electron 用户目录为 `~/Library/Application Support/TaskHive`，业务数据在其 `data/`；浏览器偏好/窗口状态在用户目录内。无窗口的 `npm run server` 默认数据目录为工程 `.data/`，也支持 `TASKHIVE_DATA_DIR`。更换 origin/端口会改变浏览器 localStorage 所属来源。
- `npm run package` 仅支持 macOS，输出 `release/mac-arm64/TaskHive.app`，直接读取 `assets/macos/TaskHive.icns`。包内生产路径为 `out/` 与生产依赖，不读 `src/`；不用 asar，供执行器 ESM/wasm 使用真实路径。Next 生产配置由构建生成，并固定 output trace 根以适配项目目录外启动。
- 当前包为 macOS 13+ / Apple Silicon、ad-hoc 签名，未做 Developer ID 公证、Intel/Windows/Linux 或升级卸载验收。若系统拦截，可在系统设置的隐私与安全性中允许。仅供本机个人学习，不发布；详细包内验收见 VALIDATION.md。包体约 1.1 GB，尚未裁剪。
- 备份入口在设置 → 通用 → 数据。密码至少 10 字符，文件加密保存；恢复先验证再暂存，重启时替换业务数据目录，原目录保留安全副本。Electron 自动重启，独立服务返回 `restart_required` 后需手动重启。备份不含绑定仓库与 worktree，重建依赖现存仓库和分支。

## 阶段 5 其余模块的来源

`src/server/schedules.ts` 依原版定时请求/类型重建本地分钟扫描器；`memory.ts` 依原版常量和工具规格实现 SQLite 条目与版本，未复用原版 `_agents` Git 存储；`cards.ts`/`restore.ts` 依原版卡片与恢复契约实现本地行为。附件、仓库浏览与执行器能力的来源已列于上表，原版云端对应实现未取得。备份是 TaskHive 自有设计。库替换、确认卡、Chief 回退以及后续队列/MCP/关注通知的运行证据见 VALIDATION.md。


## Markdown、头像与 Chief 回退补齐（2026-11-01）

- `react-native-marked@8.3.3` / `marked@18.1.2`（MIT）：原版模块 1311 使用同一组库，原版包版本未恢复。`SpecMarkdown.tsx` 继承其 Renderer，GFM 解析交给库；任务 sentinel 按模块 698 的算法、复用既有 findTaskMarkers，引用与附件复用现有组件，禁止可执行 URL，HTML 作为文字处理；表格适配正文列宽。
- `@dicebear/core@9.4.2` / `@dicebear/collection@9.4.2`：按模块 1084 使用十种原版风格、128px、actor id seed、avatarFraming 和几何精度替换，在 `lib/avatars.ts` 缓存 SVG，AgentAvatar 用 react-native-svg 显示。保留 npm 包与头像风格自身的许可/来源信息；不声称原版版本号相同。
- `cards.ts` 补全 delete_skills/delete_mcp_servers/delete_providers/delete_topics，读列表与卡片路由自写，条目形状/翻译/前端导航按 ConfirmCard 模块 1398；删除授权与主题清理复用 resources.ts，与直接页面删除共用逻辑。
- Chief 回退复用已有 `/conversations/:id/restore` 与 pi 会话叶子截断机制；没有复制原版云端恢复实现。消息叶子、旧历史按时间戳定位、`pendingRestore` 原子文件替换、跨窗口事件与“保留已执行资源操作”的界面提示为本地扩展。

本机包验证入口：先 `npm run package`，再 `node tests/e2e/smoke-packaged.mjs`。后者启动真实 `.app` 二进制，用临时用户目录验证包内 API、前端资源与当前构建一致、pi Chief 执行、会话回退和新增删除确认卡，结束后关闭测试实例并清理数据。
