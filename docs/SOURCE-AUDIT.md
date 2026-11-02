# 源材料审计与复刻依据

原材料静态审计日期：2026-10-30（Asia/Shanghai）；本地实现说明对齐：2026-11-02。原材料版本、索引和校验值保留其审计基准，不把静态字符串当作运行验证，也不表示本次重新获取了线上资料。

本地 TaskHive 当前已有自写 Expo 前端、Electron/Next 服务、SQLite、真实 pi 执行与 Git 任务闭环；阶段 5 的定时、技能/MCP/密钥注入、记忆、附件、Git 导入/浏览、七类删除确认卡、核心输入卡、Build/Chief 回退、加密备份、持久任务队列/共享并发/有限安全重试、Chief 关注/只读汇报/本地通知和 macOS arm64 本机包均已落地。HTTP MCP 已专项验证，现有 DeepSeek `deepseek-flash` 与公共 DeepWiki 在隔离开发服务/本机包的只读规划联调通过；这不扩大原材料静态审计的范围。下文第 4 节归纳的是原版规格，不是本地功能完成表。本地来源映射见 [DESKTOP.md](DESKTOP.md)，实际能力和验收边界见 [VALIDATION.md](VALIDATION.md)。

## 阅读边界与本地进度

本轮仅对齐本地实现说明，不重做 2026-10-30 的原材料审计，不改写后文原版能力、文件索引与历史哈希。第 4 节所述原版运行时/工具/云端能力是取证规格，不能当成本地完成清单。

本地目前支持多个 Agent 角色与多 Todo 并发，实际运行时为 pi；持久队列、有限安全重试、HTTP MCP、Chief 关注/只读汇报和本地通知已有记录。2026-11-02 文档核对发现的 Chief 章程/独立压缩模型执行缺口已补齐：章程进入提示，独立摘要模型通过 pi 内置扩展接入，故障回退主模型。定时唤醒、任务主动联系 Chief 等仍未接入。运行与视觉验收范围、以及未实现/未验收/范围外的区分，以 [VALIDATION.md](VALIDATION.md) 的最新专题和当前边界为准；接口细节以 [API-CONTRACTS.md](API-CONTRACTS.md) 为准。

## 1. 材料范围与版本基准

已对 `todos/README.md`、`FEATURES.md`、`API-ENDPOINTS.md`、`CLI-COMMANDS.md`、`web-remote/llms.txt` 与 `llms-full.txt` 建立完整章节索引并逐章提炼复刻约束。`llms-full.txt` 包含 37 个 `source` 章节，共 5,943 行、1,011,139 字节；其中 changelog 占 533,302 个字符。长段落按章节、标题和条目处理，完整原文仍以原目录为准。附录记录全部 source 位置及所有非 changelog 小节；没有把库随附 examples/docs 误算为 Todos 业务规格。

| 材料 | 形态 | 作用与限制 |
|---|---|---|
| README / FEATURES | 已有调查结论与功能概览 | 有助定位，文件数以实际目录核对为准 |
| API-ENDPOINTS | 缓存和 bundle 字符串提取的 endpoint 清单 | 不含完整 request/response schema，不能直接当成服务端实现 |
| CLI-COMMANDS | 从 machine CLI 提取的命令说明 | 主要描述 daemon/enroll/workspaces，不等于可脱离原平台直接运行 |
| llms.txt | 官方文档导航的本地快照 | 指向 37 个文档章节与 pricing；本文不额外抓取线上内容 |
| llms-full.txt | 官方文档正文的本地快照 | 最新 changelog 到 2026-10-29，可能晚于随包前端 |
| desktop | 49 个 TS 文件 + package.json | 由 source map sourcesContent 恢复；桌面壳、IPC、core/types 部分可直接复用 |
| executor/src/lib | 9 个 TS 文件 | settings、machineConfig、workspace、timeout、daemon 等局部源码；不是完整 executor |
| pi-runtime-src | pi-ai 192 / pi-coding-agent 244 个文件 | 恢复的 runtime 源码；完整构建仍依赖关联 packages 与第三方依赖 |
| machine + machine-beautified | 原 bundle 和格式化 bundle | CLI 0.1.69 与 npm 0.1.68；格式化不代表原始 TS 恢复 |
| web | 54 个文件，其中 29 个 JS chunk | 实际可运行的 Expo Web 导出、CSS、字体、asset、WASM；最高保真 UI 复用来源 |
| web-beautified | 对应 29 个格式化 JS | 用于追踪模块/接口，不能替代原始源码工程或其构建配置 |
| web-remote/next-chunks | 远端营销/登录页构建 | 证明 Next 存在，但不是完整 Next server 业务源码 |

前端基准：`web/desktop-manifest.json` 的 `appBuild=1d22ce31f356e5dc91ba14d759c8d326`，`exportedAt=2026-10-28T03:45:42.062Z`，bridge 协议版本 `3`。桌面应用版本为 `0.1.23`。因此本地实现应以这一构建所含行为为参照，不能把 10 月 29 日文档中的新特性全部算作现有页面已经实现。

## 2. 原版技术栈的证据与未知项

| 层 | 已观察到 | 证据 | 仍未知 |
|---|---|---|---|
| 桌面 | Electron **44.1.1** + TypeScript；macOS hiddenInset | desktop/package.json、src/main/window.ts、src/preload/index.ts；主工作流核对已安装 Todos 的 Electron Framework Info.plist 的 CFBundleVersion | 恢复 package.json 本身未含 dependency lock；44.1.1 是本机安装产物版本 |
| UI | React / React DOM **19.2.3** | web-beautified/entry bundle 内明确 version 字符串 | 原 renderer package.json 与完整 lockfile 未恢复 |
| 跨端与路由 | Expo、Metro、Expo Router、React Native Web | web/index.html 的导出说明、metadata.json bundler=metro、entry module 9 route context | Expo/Router/RNW 精确版本未从 package 声明确认 |
| 样式 | NativeWind / CSS interop、Tailwind 工具类、设计 token | web/_expo/static/css 的 `--css-interop-nativewind:true`、`--tw-*` 和主题色值 | NativeWind/Tailwind 的精确版本未确认 |
| 字体 | Inter + JetBrains Mono，本地 woff2 | web/index.html 与 web/fonts | 无需另选字体或重新下载 |
| 云服务端 | Next.js 与同源 REST API / SSE | web-remote/next-chunks、desktop/src/main/localApp.ts、web API 调用 | Next server 原始业务代码、数据库 schema、数据库产品与原 Next 精确版本未恢复 |
| 默认 runtime | @earendil-works/pi-ai **1.0.0** / pi-coding-agent **1.0.0** | pi-runtime/*/package.json | 不是完整 upstream monorepo；部分依赖/构建资源需补齐 |
| executor | @todos-dev/cli **0.1.69**，Node >=22.19.0 | machine/package.json | 完整原始 executor TS 未恢复 |
| executor 依赖 | Claude Agent SDK 0.3.226；MCP SDK ^1.29.0；eventsource ^4.1.0；undici ^7；yaml ^2.9.0 | machine/package.json | 不应拿版本区间声称为实际锁定版本 |
| 隧道与存储 | tds-tunnel、Tailscale 路径；云对象存储 R2（官方 worktrees/platform-machines 文档） | 已有 README 与保存文档 | 本地版不需要继承云隧道与 R2；不能推断完整服务端数据库栈 |

本地持久化方案是新建服务端的工程选择，不应标为“原版数据库”。原版浏览器的 `/app` 是 Expo SPA，Next 主要承载 API 与营销/登录；不能另写一套 Next React 页面替代已有 Expo 页面后宣称 1:1。

## 3. 本地版本的复用与排除边界

2026-10-31 已调整前端策略：原始 TS/共享模块/资源按来源复用，原页面压缩构建只作项目外的只读参照，前端自行编写 TSX，缺失服务端由本地重建。不得复制美化后的 bundle JS 冒充 TSX 源码，也不改写原材料的 vendor chunk。React Native Web 技术栈、设计 token、图标几何、字体与路由行为按原版参照恢复；编辑器和预览等仍有已记录的实现差异；Markdown 与头像现已使用原版同库（react-native-marked/marked、DiceBear），原版精确版本未恢复，本地锁定兼容版本。

本地服务端只监听 loopback，默认本地身份，不再访问 Todos 云登录、OAuth consume、Stripe checkout、credits 充值、托管 sandbox、自动更新或遥测端点。原版收费 quota 不作为本地功能限制。原模型厂商 API、本机第三方 agent CLI 的订阅/API key 与免费本地模型是不同来源；“本地版不收订阅费”不代表第三方模型会免费。

原 `/upgrade`、Team Plan、Usage 中涉及商业服务的内容需要按本地产品语义处理：保留可回退的原 UI 基准，对付款/云 sandbox 动作返回明确不提供，避免假装 checkout 成功或制造无穷 credits。Providers 保留自定义 endpoint 路径，可配置 OpenAI 兼容服务；具体本地模型产品的兼容性未逐一验收。pi 运行时、本机登记与 Git 合并现已接通，仍不得把测试模型的回复或配置保存当成真实厂商连通验收。

原版 `~/.tds`、个人 CLI 登录与现有 Git 仓库是用户现存资产；本地 TaskHive 使用自己的数据目录。复用原 import/worktree 逻辑时必须审视初始化 Git、改 remote、提交、push、hard reset/clean、进程回收等副作用，不能把云端流程不加改造地运行在用户原目录。

## 4. 37 个文档章节的结论

### Overview

来源：`todos/web-remote/llms-full.txt:1`（https://todos.dev/docs/overview）。

以 todo 为工作单元的人和 agent 协作空间；Chief 编排、多任务并行；自有机器和 BYOK 是基础路径。计划确认、变更验收、工具授权、secret 授权互相独立。

### Install

来源：`todos/web-remote/llms-full.txt:37`（https://todos.dev/docs/install）。

客户端支持桌面、Web/PWA、手机；初始化顺序为机器、runtime/model、Chief/agent、项目。原版 GitHub/Google/邮箱登录、云机器与订阅引导属于云服务；本地版使用本地身份与本地设置。

### Quick start

来源：`todos/web-remote/llms-full.txt:307`（https://todos.dev/docs/quickstart）。

侧栏、Chief 对话和四列团队看板构成工作空间；创建项目与 agent，New task 两步表单，Plan first/Run now，Confirm、Changes、Verification、AI review、Done/merge、Files 与同步形成闭环。

### Concepts

来源：`todos/web-remote/llms-full.txt:512`（https://todos.dev/docs/concepts）。

Team 是资源边界，Project 绑定 Git，Todo 持有人类 owner，Build 是一次工作尝试且 id 也是 conversationId；Agent 是角色和模型配置，Machine 承接 turn；Topic 分隔 Chief 上下文，文档卡承载计划/问题/确认/敏感输入。

### Todos

来源：`todos/web-remote/llms-full.txt:756`（https://todos.dev/docs/todos）。

九个展示 phase：To Do、Queued、Planning、Confirm、Building、Review、Done、Failed、Closed。Confirm/Review 是核心 gate；Done 可合并或只完成；Continue 复用 build，Start over 新建 build；未启动任务可在同 team 移项目，owner 决定通知。

### Chief

来源：`todos/web-remote/llms-full.txt:834`（https://todos.dev/docs/chief）。

响应式对话+团队看板，Backlog/In progress/Needs you/Done；可折叠与拖动分隔线、卡片拖入对话、全局搜索和键盘快捷键。Topic 有 brief、上下文占用、watch 与定时 check-in；Chief 查询实时任务进展，不依赖记忆猜测。

### Agents

来源：`todos/web-remote/llms-full.txt:977`（https://todos.dev/docs/agents）。

团队网格/组织图，详情 Overview/Memory 等视图；role、runtime/model、thinking、额外配置、默认 skills、工具与连接授权。默认工具与高风险开关分开；更换模型/引擎延续工作上下文。

### Conversations

来源：`todos/web-remote/llms-full.txt:1060`（https://todos.dev/docs/conversation）。

一轮包含 thinking、工具卡、最终回复和运行状态；中途 steer、断点 rewind、消息引用、@agent /skill ~project #todo &machine、图片/附件/语音和自动压缩。重放与物理 Git 恢复必须一致。

### Plans and diffs

来源：`todos/web-remote/llms-full.txt:1128`（https://todos.dev/docs/plans-and-diffs）。

Plan 在修改代码前生成且带版本；Changes 显示行级 diff、文件预览与版本比较。Question、Confirm、Input 是不同文档类型；历史 build 的会话与文档可回看。

### AI review

来源：`todos/web-remote/llms-full.txt:1180`（https://todos.dev/docs/ai-review）。

只在 Confirm 或 Review 等停靠 gate 时发起，另一 agent 只读审计划或 diff；审阅是同一工作记录的一部分，不能冒充 owner 的最终确认。

### Skills

来源：`todos/web-remote/llms-full.txt:1231`（https://todos.dev/docs/skills）。

SKILL.md 文件夹及伴随资源，可从本地、批量、GitHub 或 agent 创建导入。每 agent 默认 skill 最多 10 个，也可会话中 / 提及；库具备历史、diff、restore 和删除记录；删除需人工确认。

### Memory

来源：`todos/web-remote/llms-full.txt:1288`（https://todos.dev/docs/memory）。

每 agent 私有长期记忆，可全队或项目作用域；最多 100 项，每轮注入 10,000 字符；80% 压力触发整理提示，支持短期 expiresAt。管理员可查看、改错、删项和比较版本，不手写新经验。

### Context and persistence

来源：`todos/web-remote/llms-full.txt:1350`（https://todos.dev/docs/context）。

Charter 由人维护、Memory 由 agent 维护、项目/todo/build 由平台持久化；每轮注入前两者，第三层按需查询。Topic 不是持久知识层，删 topic 不应删团队上下文。

### Schedules

来源：`todos/web-remote/llms-full.txt:1433`（https://todos.dev/docs/schedules）。

团队 Schedules 页管理 hourly/daily/weekly/once，按本地时区日历计算，可覆盖 agent/machine。触发新 build 并跳过 planning，仍停在 Review；关闭任务、缺 agent、机器/额度等有明确 skipped 状态，不补跑积压周期。只有 todo owner 可改规则。

### Inbox and notifications

来源：`todos/web-remote/llms-full.txt:1494`（https://todos.dev/docs/inbox）。

Needs you 统一显示 gate、问题和错误，区分本人待决策与 Chief/他人跟进；结构化问题可多选/自填，过期卡与撤回卡需正确失效。原版支持系统通知、Web push 与邮件偏好。

### Mobile

来源：`todos/web-remote/llms-full.txt:1542`（https://todos.dev/docs/mobile）。

移动端保留完整工作空间，语音、图片批注、swipe/下拉手势和 PWA；部分 OAuth、目录导入和账单操作依赖桌面。桌面复刻不必再造单独移动简版。

### Teams

来源：`todos/web-remote/llms-full.txt:1583`（https://todos.dev/docs/teams）。

团队切换、成员与 agent 组织图、设置 General/Plan/Members/Machines、GitHub 账户；admin 与 member 权限分开。Free/Pro 项目/agent/机器/storage 限额与 credits 是商业规则，本地版排除收费流程。

### Projects

来源：`todos/web-remote/llms-full.txt:1655`（https://todos.dev/docs/projects）。

项目连接 GitHub、托管新仓库、本地导入或其他 Git；支持 pin、base branch、description、squash/delete branch 设置、Files/History/Tags。无仓库项目不能运行；删除级联任务/构建/托管仓库。

### Repos on Todos

来源：`todos/web-remote/llms-full.txt:1746`（https://todos.dev/docs/platform-git）。

原版服务器托管 Git，无 GitHub PR/Actions；每 build 分支，Done 可 merge 或仅完成，支持 squash。本地导入会初始化 Git、提交、增加 todos remote 并推送，不能直接对用户已有目录无提示复用这些写操作。

### Other git servers

来源：`todos/web-remote/llms-full.txt:1825`（https://todos.dev/docs/external-git）。

HTTPS token 或 SSH deploy key，固定服务端 host key，读取 branches、按需 blobless mirror，构建机器直接 clone/push；外部平台不自动创建 MR/PR。凭据加密并仅按运行领取，token 更新不应写入会话。

### Machines

来源：`todos/web-remote/llms-full.txt:1938`（https://todos.dev/docs/machines）。

自己的机器与平台机器；Builds/Remote shell/Computer use/Runtimes 独立开关，按机器并发。Automatic 与 pin 语义不同，pin 不回退；离线、恢复、移除状态有明确时限。必须真实上报在线与 runtime 能力。

### Platform machines

来源：`todos/web-remote/llms-full.txt:2077`（https://todos.dev/docs/platform-machines）。

Cloudflare Sandbox 云容器，Small/Medium/Large、credits 计费、10 分钟 idle 睡眠、R2 备份与唤醒；无远程 shell/用户桌面能力。此商业托管功能在本地版排除。

### Model providers

来源：`todos/web-remote/llms-full.txt:2154`（https://todos.dev/docs/providers）。

内置 pi 使用 team provider：厂商 API key、OAuth 订阅或自定义 OpenAI/Anthropic/Google 兼容 endpoint；模型发现与验证独立，catalog 不保证具体账户可调用。凭据 AES-GCM 加密，读取接口不返回明文，领取 turn 时只给必要 credential。

### External runtimes

来源：`todos/web-remote/llms-full.txt:2220`（https://todos.dev/docs/runtimes）。

21 种外部 agent CLI 与内置 pi 并存，复用本机登录与自有订阅；按机器探测安装、登录、model、配额，逐 runtime 开关。ACP/RPC/stream-json 差异影响 steer、rewind、图片、usage；切引擎用摘要保上下文。不能把命令名存在当成可执行任务。

### Connections

来源：`todos/web-remote/llms-full.txt:2468`（https://todos.dev/docs/mcp-servers）。

Connections 是 outbound MCP：catalog OAuth 与自定义 HTTP/stdio；agent 按连接授权，secret headers/env 只写不读。包括 Playwright、Cua Driver、Obsidian 本地项；一 team 共享账户，每 agent 的连接是权限边界。

### Secrets

来源：`todos/web-remote/llms-full.txt:2660`（https://todos.dev/docs/secrets）。

Team 与 project scope，项目同名覆盖 team；名字/description 可读，value write-only；仅在 agent 已授权时以进程 env 注入，不进入 prompt/transcript。每 scope 名字唯一，改 scope 需要重建。

### Permissions

来源：`todos/web-remote/llms-full.txt:2730`（https://todos.dev/docs/permissions）。

Agent tool grant、machine consent、team role、API key scope 四层；push/merge/tag/remote shell/secret/connection 权限不能与模型选择混淆。Chief 代理当前用户，不能越过其 team role；schedule/rewind 按 owner 限制。

### Remote shell

来源：`todos/web-remote/llms-full.txt:2801`（https://todos.dev/docs/remote-shell）。

agent remote_shell grant 与目标 own machine switch 双向授权；持久 shell 保留 cwd/env/background process，断线重建时提示。该 shell 能达用户账户文件，不能用它冒充 build worktree 的受限 bash。

### Browser use

来源：`todos/web-remote/llms-full.txt:2858`（https://todos.dev/docs/browser-use）。

本地 Playwright MCP extension 连接已登录 Chrome/Edge，在受支持 own desktop machine 运行；扩展探测、可选 token、agent grant 和连接 approval 分开；缺扩展/未授权/版本过旧给独立状态。

### Computer use

来源：`todos/web-remote/llms-full.txt:2997`（https://todos.dev/docs/computer-use）。

Cua Driver 本地桌面 MCP，需要已安装 driver、系统授权、machine Computer use 开关和 agent connection grant；桌面 lease 同一时刻仅一 turn 使用，锁屏/被占用必须返回真实状态。后台 delivery 与最后手段原则均属于执行层行为。

### CLI

来源：`todos/web-remote/llms-full.txt:3210`（https://todos.dev/docs/cli）。

tds daemon 的 start/stop/restart/upgrade/logs/logout/status/version，前后台模式、server/team/name/workspaces 配置、代理继承和文件布局。~/.tds 原版数据是现有用户资产，本地复刻应使用自己的数据目录。

### Worktrees and Cleanup

来源：`todos/web-remote/llms-full.txt:3321`（https://todos.dev/docs/worktrees）。

Project base clone 与每 build Git worktree 隔离；每项目锁、冷启动/热复用/断点对齐、只读回滚、turn checkpoint 同步 push、延后备份/清理。7 天 TTL 与 24 小时 housekeeping 按目录 mtime；原版 R2 与云机睡眠需本地替代。

### MCP

来源：`todos/web-remote/llms-full.txt:3604`（https://todos.dev/docs/mcp）。

Inbound MCP 是 stateless Streamable HTTP + Bearer API key，35 tools，14 read/21 write；Chief topics、workspace 读、todo 写、dispatch/gate、schedule/lifecycle、GitHub、secret/connection 管理。每 key 按 tool 选择，不应由 UI 假设已实现。

### API keys

来源：`todos/web-remote/llms-full.txt:3908`（https://todos.dev/docs/api-keys）。

每人 key，一次显示明文，MCP tool scope 与 Git read/write 独立，machine enrollment 是第三条路径；撤销 key 不会自动撤销已换发的 machine credential。

### GitHub

来源：`todos/web-remote/llms-full.txt:3967`（https://todos.dev/docs/github）。

GitHub App installation 属于云服务集成；账户/organization 限定 team，项目选 repo/base branch，每 build tds/conv-*，Done 可生成/合并 PR。纯本地版不应继续依赖原 Todos GitHub App。

### Troubleshooting

来源：`todos/web-remote/llms-full.txt:4031`（https://todos.dev/docs/troubleshooting）。

按 provider/model、repo、machine/agent 分组：401/404/429/配额/容量/断流/参数兼容/工作区丢失/机器离线等。UI 保留易懂分类和 Show original error；重试与切模型不能丢 conversation。

### Changelog

来源：`todos/web-remote/llms-full.txt:4197`（https://todos.dev/docs/changelog）。

覆盖 2026-06-04 至 2026-10-29 的逐日演进，包含初始 terminal design、Primer、actor 合并、URL routing，到 React Native/Expo 跨端工作空间、21 runtime、文件/文档预览、MCP、worktree 与分享。最新 10-29 条目包含 long image 分享、长粘贴附件、Markdown 分块、topic meter、watch system notices 和 skill 授权变更；不能据此推断 10-28 build 已含全部变化。

## 5. 原构建完整路由清单

以下来自 `web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js` 的 Metro module 9（约第 125–207 行）。这是 route context 清单，不能单凭路由存在认定对应服务能力已接通。生产挂载点为 `/app`，下表省略此前缀；`*.web.tsx` 为同一路由的 Web 变体。

| 路由源文件 | 对应 URL |
|---|---|
| `_layout.tsx` | `布局入口` |
| `account.tsx` | `/account` |
| `admin/builds.tsx` | `/admin/builds` |
| `admin/feedback.tsx` | `/admin/feedback` |
| `admin/users.tsx` | `/admin/users` |
| `api-keys.tsx` | `/api-keys` |
| `chat.tsx` | `/chat` |
| `chief/settings.tsx` | `/chief/settings` |
| `diff-preview.tsx` | `/diff-preview` |
| `document/[docId].tsx` | `/document/[docId]` |
| `feedback.tsx` | `/feedback` |
| `file/[projectId].tsx` | `/file/[projectId]` |
| `github/connect.tsx` | `/github/connect` |
| `github/connected.tsx` | `/github/connected` |
| `inbox.tsx` | `/inbox` |
| `index.tsx` | `/` |
| `login.tsx` | `/login` |
| `mcp.tsx` | `/mcp` |
| `onboarding.tsx` | `/onboarding` |
| `project/[id]/files.tsx` | `/project/[id]/files` |
| `project/[id]/index.tsx` | `/project/[id]` |
| `project/[id]/settings.tsx` | `/project/[id]/settings` |
| `project/new.tsx` | `/project/new` |
| `qr/[requestId].tsx` | `/qr/[requestId]` |
| `qr/scan.tsx` | `/qr/scan` |
| `qr/scan.web.tsx` | `/qr/scan` |
| `resources/agents/[id].tsx` | `/resources/agents/[id]` |
| `resources/connections.tsx` | `/resources/connections` |
| `resources/machines/[id].tsx` | `/resources/machines/[id]` |
| `resources/machines/index.tsx` | `/resources/machines` |
| `resources/mcp-servers.tsx` | `/resources/mcp-servers` |
| `resources/members/[id].tsx` | `/resources/members/[id]` |
| `resources/providers.tsx` | `/resources/providers` |
| `resources/secrets.tsx` | `/resources/secrets` |
| `resources/skills/[id].tsx` | `/resources/skills/[id]` |
| `resources/skills/import.tsx` | `/resources/skills/import` |
| `resources/skills/import.web.tsx` | `/resources/skills/import` |
| `resources/skills/index.tsx` | `/resources/skills` |
| `resources/usage.tsx` | `/resources/usage` |
| `schedules.tsx` | `/schedules` |
| `settings.tsx` | `/settings` |
| `team/index.tsx` | `/team` |
| `team/new.tsx` | `/team/new` |
| `team/settings.tsx` | `/team/settings` |
| `todo/[id].tsx` | `/todo/[id]` |
| `upgrade.tsx` | `/upgrade` |

`FEATURES.md` 的 `/models`、`/install` 是概览级记录；当前 Metro module 9 未列出这两个独立页面，不应擅自补一个新设计并称为恢复页面。原 `/resources/mcp-servers` 与 `/resources/connections` 同时存在，需要依原页面行为确认别名/历史入口。

## 6. 授权与第三方声明的保存

这是来源记录而非许可推定：`desktop/package.json` 标记 `private:true`，恢复材料不含能够把整份 Todos 业务代码改发为 MIT 的许可。`pi-ai` 和 `pi-coding-agent` 的 package.json 则明确 `license:MIT`、author Mario Zechner、repository `earendil-works/pi`。Web bundle 内保留 React/Meta MIT、StackBlitz MIT 等版权/许可注释。复制时保留原文件声明、package metadata 与可用 license；新增代码的声明不能覆盖 vendor 代码的原声明。本文不把私有 monorepo 的不可访问状态等同于开源授权，也不额外构造未经证实的法律结论。

## 7. 全量章节索引与校验

下表 SHA-256 对应 2026-10-30 审计时的原材料文件字节，用于后续核对有无变化；本轮未重新计算全部原材料校验值。原材料保持在 `../todos`，没有因本次文档对齐改写。

| 文件 | 字节 | SHA-256 |
|---|---:|---|
| `todos/README.md` | 3879 | `84ab3727d50e2132fce8fd9cce31d5fe9b9f70f8cf7411795d149009b886c935` |
| `todos/FEATURES.md` | 5066 | `1497c023c18d7d4e1445dbdebfa9ecf7660905d79bcf91389d24a27ab81d3e08` |
| `todos/API-ENDPOINTS.md` | 2277 | `a3cb47026ea4c9759de4fb86733835c6ba0bbbefaed926fc7a483bd7eeba468a` |
| `todos/CLI-COMMANDS.md` | 987 | `dac339035ac531bdfad9392e4746b86e35aefe4d072c9856e620af1cc079ce3d` |
| `todos/web-remote/llms.txt` | 6854 | `87dc110bb55dc42fed254041bb46c7aeba9e81300262ea662ba1f1297dc4b61f` |
| `todos/web-remote/llms-full.txt` | 1011139 | `363fa7c10dd6ddcd8c2d3a7736f586bac4bba53b147b1c7ad11aa6301512cc9a` |
| `todos/web/desktop-manifest.json` | 112 | `7b443e9a9d35cdfdf056f7945da5cddfe4fad37f2abea67a9d31363618337e50` |

### 全部 source 与小节位置


**https://todos.dev/docs/overview**（原文第 1 行）

- L3 · Overview
- L11 · Where the work runs
- L17 · The most you have to decide
- L28 · Where next

**https://todos.dev/docs/install**（原文第 37 行）

- L39 · Install
- L43 · 1. Install the client and sign in
- L47 · Choose how to install
- L58 · Sign in and create your first team
- L71 · 2. Tour the "Team setup" wizard and AI assistant shortcut
- L87 · 3. Step 1: Add machine (Bring a machine online)
- L93 · Option A: Use the Todos desktop app (zero commands)
- L108 · Option B: Use the `tds` CLI in a terminal
- L126 · Option C: Enroll a headless cloud server (VPS) with an API key
- L144 · Option D: Use a Pro cloud sandbox (Platform machine)
- L152 · 4. Step 2: Add runtime and model (Connect a model)
- L156 · Option A: Use "External CLIs" (External runtimes, zero API key setup)
- L170 · Option B: Configure the "Built-in runtime (`pi`)" with a model provider
- L178 · A. Add a model vendor API key (Anthropic, OpenAI, DeepSeek, Google, xAI, OpenRouter, etc.)
- L187 · B. Connect a paid subscription via OAuth (ChatGPT / Codex, GitHub Copilot, xAI)
- L199 · C. Add a custom endpoint (OpenAI / Anthropic / Google-compatible gateways, Ollama, LM Studio, vLLM)
- L215 · D. Use Pro's built-in models (zero key setup)
- L221 · 5. Step 3: Set up team (Create Chief and worker agents)
- L239 · 6. Step 4: Create project and enter the Workspace
- L257 · 7. Everyday management and updating the CLI or desktop app
- L261 · Update the CLI or desktop app
- L282 · Common `tds` CLI commands
- L296 · Where next

**https://todos.dev/docs/quickstart**（原文第 307 行）

- L309 · Quick start
- L313 · 1. Finish initial setup and tour the Workspace
- L327 · The Workspace layout
- L341 · 2. Create a project and connect a repository
- L357 · 3. Check or create your agents
- L361 · Option A: Manually on the Team page
- L372 · Option B: Ask Chief in the Workspace
- L381 · 4. Create and start a todo
- L385 · Option A: Step by step in the UI
- L405 · Option B: Ask Chief in the Workspace conversation
- L409 · 5. Review and confirm the plan (the Confirm gate)
- L431 · 6. Inspect the diff and verify changes (the Review gate)
- L450 · 7. Complete the todo and merge
- L468 · 8. View deliverables, browse Files, or sync to your machine
- L478 · Browse, download, and upload on the project's `Files` page
- L489 · Use `Branch and pull request` (`Sync to machine` & `Git`)
- L502 · Where next

**https://todos.dev/docs/concepts**（原文第 512 行）

- L514 · Concepts
- L520 · How the pieces fit together
- L538 · Team
- L550 · Project
- L564 · Todo
- L578 · Phases
- L603 · Build and run
- L615 · Agent
- L634 · Runtime and model
- L647 · Chief
- L660 · Topic
- L670 · Machine
- L689 · Skill
- L699 · Memory
- L707 · How knowledge layers compare
- L721 · Connections and secrets
- L731 · Documents
- L746 · Where next

**https://todos.dev/docs/todos**（原文第 756 行）

- L758 · Todos
- L762 · Phases
- L778 · Where a todo waits for you
- L793 · Completing and merging
- L804 · Running many at once
- L810 · Rerunning
- L819 · Ownership and moving projects
- L825 · Where next

**https://todos.dev/docs/chief**（原文第 834 行）

- L836 · Chief
- L842 · The Workspace
- L860 · Topics
- L877 · What a turn sends to the model
- L893 · When to open a new topic
- L905 · What Chief works from
- L918 · Building the team
- L926 · Handing out work
- L938 · Keeping track
- L949 · What Chief reads
- L957 · Context
- L969 · Where next

**https://todos.dev/docs/agents**（原文第 977 行）

- L979 · Agents
- L985 · Set up an agent
- L989 · Manual: on the agent's page
- L999 · Automatic: ask Chief
- L1010 · What an agent carries
- L1028 · Change an agent's model
- L1036 · What an agent does
- L1046 · Removing an agent
- L1050 · Where next

**https://todos.dev/docs/conversation**（原文第 1060 行）

- L1062 · Conversations
- L1066 · The shape of a run
- L1072 · Steering mid-turn
- L1080 · Rewinding
- L1090 · Mentions
- L1104 · Images and attachments
- L1112 · Voice
- L1116 · Context
- L1120 · Where next

**https://todos.dev/docs/plans-and-diffs**（原文第 1128 行）

- L1130 · Plans and diffs
- L1134 · The plan
- L1142 · The changes
- L1150 · Other documents
- L1162 · Run history
- L1168 · Before you read it yourself
- L1172 · Where next

**https://todos.dev/docs/ai-review**（原文第 1180 行）

- L1182 · AI review
- L1188 · When a review is possible
- L1199 · Start one
- L1207 · What happens
- L1217 · Limits
- L1223 · Where next

**https://todos.dev/docs/skills**（原文第 1231 行）

- L1233 · Skills
- L1239 · What a skill is
- L1245 · Add a skill
- L1257 · Give a skill to an agent
- L1263 · Agents writing skills
- L1267 · Version history and restore
- L1276 · Deleting
- L1280 · Where next

**https://todos.dev/docs/memory**（原文第 1288 行）

- L1290 · Memory
- L1296 · What gets saved
- L1306 · Scope
- L1316 · Automatic tidying
- L1324 · Reading and correcting it
- L1336 · Cost
- L1342 · Where next

**https://todos.dev/docs/context**（原文第 1350 行）

- L1352 · Context and persistence
- L1358 · The three layers
- L1370 · Charter
- L1378 · Memory
- L1386 · Projects and todos
- L1402 · How each turn uses the layers
- L1411 · How a preference travels
- L1419 · The conversation itself
- L1425 · Where next

**https://todos.dev/docs/schedules**（原文第 1433 行）

- L1435 · Schedules
- L1441 · Set one up
- L1458 · What a firing does
- L1481 · Who can manage rules
- L1487 · Where next

**https://todos.dev/docs/inbox**（原文第 1494 行）

- L1496 · Inbox and notifications
- L1500 · What notifies you
- L1514 · Answering a question
- L1522 · Notifications
- L1534 · Where next

**https://todos.dev/docs/mobile**（原文第 1542 行）

- L1544 · Mobile
- L1548 · Install to the Home Screen
- L1560 · Voice
- L1564 · What is web-only
- L1575 · Where next

**https://todos.dev/docs/teams**（原文第 1583 行）

- L1585 · Teams
- L1591 · Members
- L1601 · Team settings
- L1612 · Machines
- L1618 · Plans
- L1626 · Credits
- L1647 · Where next

**https://todos.dev/docs/projects**（原文第 1655 行）

- L1657 · Projects
- L1663 · Connect a repository
- L1677 · Base branch
- L1683 · Project settings
- L1697 · Files
- L1703 · Tags
- L1707 · Deleting a project
- L1711 · Frequently asked questions
- L1713 · Can I work directly with a local folder on my computer?
- L1723 · Why does a project need a Git repository?
- L1727 · Can I use a third-party or self-hosted Git service?
- L1731 · When using a third-party Git host, is my code uploaded to Todos?
- L1737 · Where next

**https://todos.dev/docs/platform-git**（原文第 1746 行）

- L1748 · Repos on Todos
- L1754 · Create one
- L1760 · Import a local folder (desktop app)
- L1773 · How merging works
- L1783 · Differences from a GitHub project
- L1792 · Clone and push locally
- L1813 · Limits
- L1817 · Where next

**https://todos.dev/docs/external-git**（原文第 1825 行）

- L1827 · Other git servers
- L1833 · Connect one
- L1849 · SSH deploy keys
- L1861 · Server host keys and switching machines
- L1872 · Tokens
- L1890 · How it works
- L1900 · Merging
- L1911 · Changing the credential
- L1920 · Limits
- L1930 · Where next

**https://todos.dev/docs/machines**（原文第 1938 行）

- L1940 · Machines
- L1948 · Enroll one
- L1965 · Per-machine switches
- L1978 · Concurrency
- L1982 · Pin work to one machine
- L2010 · Choosing a machine
- L2018 · Running commands on the machine
- L2028 · The machine page
- L2048 · Offline and removal
- L2061 · Limits
- L2065 · Where next

**https://todos.dev/docs/platform-machines**（原文第 2077 行）

- L2079 · Platform machines
- L2083 · Get one
- L2089 · Sizes and cost
- L2105 · Sleeping and waking
- L2115 · Resizing
- L2126 · Disk and workspace
- L2132 · What it cannot do
- L2145 · Where next

**https://todos.dev/docs/providers**（原文第 2154 行）

- L2156 · Model providers
- L2164 · Add a provider
- L2176 · Asking Chief
- L2180 · What machines see
- L2186 · The model picker
- L2192 · Ids break behind a redacting gateway
- L2201 · Key storage
- L2207 · Older CLIs
- L2211 · Where next

**https://todos.dev/docs/runtimes**（原文第 2220 行）

- L2222 · External runtimes
- L2226 · What it actually is
- L2262 · How is this different from using Codex or Claude Code myself?
- L2299 · How is this different from the built-in runtime calling the same model?
- L2305 · Can it reach files on my computer?
- L2313 · Get started
- L2381 · Per-machine switches
- L2387 · Usage
- L2416 · Differences from the built-in runtime
- L2437 · Troubleshooting
- L2460 · Where next

**https://todos.dev/docs/mcp-servers**（原文第 2468 行）

- L2470 · Connections
- L2480 · Connect an app from the catalog
- L2510 · Staying signed in
- L2514 · Browser (Playwright)
- L2526 · Computer use (Cua Driver)
- L2539 · Notes (Obsidian)
- L2551 · Custom connections (advanced)
- L2565 · Remote or local
- L2573 · Credentials
- L2581 · Upgrading to one-click
- L2585 · Self-hosted Jira / Confluence
- L2613 · Self-managed GitLab
- L2629 · Grant a connection to an agent
- L2644 · Removing a connection
- L2650 · Where next

**https://todos.dev/docs/secrets**（原文第 2660 行）

- L2662 · Secrets
- L2668 · Add a secret
- L2685 · Team and project secrets
- L2700 · Grant a secret to an agent
- L2708 · What the agent sees
- L2716 · When a variable is missing
- L2722 · Where next

**https://todos.dev/docs/permissions**（原文第 2730 行）

- L2732 · Permissions
- L2736 · Agent tools
- L2755 · Machine switches
- L2768 · People
- L2785 · API keys
- L2791 · Where next

**https://todos.dev/docs/remote-shell**（原文第 2801 行）

- L2803 · Remote shell
- L2811 · Enable it on the machine
- L2821 · Grant it to an agent
- L2829 · What the shell behaves like
- L2841 · When the tool is missing
- L2849 · Where next

**https://todos.dev/docs/browser-use**（原文第 2858 行）

- L2860 · Browser use
- L2866 · Prerequisites
- L2875 · Step-by-step setup
- L2877 · Step 1: Install the Playwright Extension in your browser
- L2883 · Step 2: Connect Playwright for the team
- L2894 · Step 3: Save the extension token (optional, skips per-connection approval)
- L2905 · Step 4: Grant the connection to an agent
- L2915 · Step 5: Run a task and share a tab
- L2921 · How it works and machine states
- L2923 · How it works
- L2930 · Machine states on the connection card
- L2943 · Troubleshooting
- L2945 · 1. I installed the Playwright Extension, why does the card still say "Extension not detected"?
- L2951 · 2. Do I need to strip `PLAYWRIGHT_MCP_EXTENSION_TOKEN=` when pasting the token?
- L2955 · 3. I have multiple browser profiles and the token connects to the wrong one (or fails to connect)
- L2967 · 4. The agent says `mcp__playwright__*` tools are missing from its toolset
- L2976 · 5. The agent reports that a call is "waiting for the extension or approval"
- L2984 · 6. The agent opened a fresh window without my login instead of using my open tab
- L2988 · Where next

**https://todos.dev/docs/computer-use**（原文第 2997 行）

- L2999 · Computer use
- L3005 · Prerequisites
- L3013 · Step-by-step setup
- L3015 · Step 1: Install Cua Driver on the desktop machine
- L3030 · Step 2: Grant macOS permissions (one-time setup on macOS)
- L3050 · Step 3: Turn on Computer use on the machine's page
- L3062 · Step 4: Connect Cua Driver and grant it to agents
- L3075 · Step 5: Verify the card status and run a task
- L3081 · How it works and machine states
- L3083 · Claim-time conditions
- L3094 · Machine states on the connection card
- L3109 · Background delivery, desktop lease, and last-resort rule
- L3115 · Troubleshooting
- L3117 · 1. macOS dialog: `You can’t open the application “CuaDriver” because it is not responding`
- L3129 · 2. I enabled both permissions in macOS System Settings, why does `cua-driver call list_apps` still say `permissions_pending` (or the card still say permissions are missing)?
- L3145 · 3. The card says "Cua Driver installed — permissions not verified (its daemon is not running)" — do I need to fix anything?
- L3151 · 4. I already installed `tds` v0.1.67 on my machine, why does the card still say "Update tds on this machine"?
- L3163 · 5. I turned on the Computer use switch, why did the card still say "Computer use is off on this machine"?
- L3167 · 6. The agent says `mcp__cua-driver__*` tools are absent from its toolset
- L3177 · 7. The agent received "This machine's desktop is in use by another turn"
- L3184 · 8. The agent received "This machine's screen is locked"
- L3200 · Where next

**https://todos.dev/docs/cli**（原文第 3210 行）

- L3212 · CLI
- L3222 · Commands
- L3237 · tds start
- L3258 · tds logs
- L3267 · tds upgrade
- L3277 · tds stop and tds logout
- L3283 · Environment variables
- L3297 · Files on disk
- L3308 · tds provider
- L3312 · Where next

**https://todos.dev/docs/worktrees**（原文第 3321 行）

- L3323 · Worktrees and Cleanup
- L3331 · What a worktree is: three layers and how objects relate
- L3341 · Object mapping and on-disk layout
- L3365 · End-to-end lifecycle: following a single task
- L3391 · 1. Before the turn starts: draining prior wrap-up and locking the project
- L3397 · 2. Per-command credential injection and base clone preparation
- L3407 · 3. Creating, hot-reusing, or re-aligning the worktree
- L3417 · 4. In-turn execution, read-only enforcement, and checkpoint commits
- L3425 · 5. Synchronous branch push and stray process cleanup
- L3432 · Retention period and expiration rules
- L3436 · When expiration is measured, what is kept, and what triggers cleanup
- L3457 · Automatic vs. manual cleanup: what is deleted and what survives
- L3459 · How automatic cleanup works
- L3468 · How to clean up manually
- L3480 · What cleanup deletes vs. what it preserves
- L3494 · Behavior across common scenarios
- L3496 · 1. Rerunning a todo (Continue vs. Start over)
- L3501 · 2. Rewinding / Restoring to a checkpoint
- L3508 · 3. Switching machines (cross-machine handoff and returning)
- L3514 · 4. Completing, closing, or reopening a todo
- L3520 · 5. Machine offline, restart, and network recovery
- L3525 · 6. Disk pressure and external drives
- L3530 · Potential issues and troubleshooting
- L3532 · 1. Leftover partial directories or corrupt local refs
- L3540 · 2. Leftover Git index lock (`index.lock`)
- L3546 · 3. Commit-less nested Git repository inside the worktree
- L3552 · 4. Branch is pushed remotely, but the local worktree is missing
- L3558 · 5. Risk of losing unpushed changes (`push_failed`)
- L3564 · 6. Remote branch divergence (`remote branch diverged`)
- L3570 · 7. Background processes or daemon restarts inside a build worktree
- L3576 · What users and agents can and cannot do
- L3578 · What you can do
- L3585 · What to avoid
- L3593 · Where next

**https://todos.dev/docs/mcp**（原文第 3604 行）

- L3606 · MCP
- L3610 · Overview
- L3619 · Step-by-step setup
- L3623 · Step 1: Create an API key and select MCP tools
- L3636 · Step 2: Copy the remote server URL
- L3648 · Step 3: Add Todos to your client
- L3652 · Claude Code
- L3661 · Cursor
- L3678 · VS Code
- L3696 · Codex
- L3706 · Personal AI assistants and other MCP clients
- L3711 · Step 4: Reload and verify the connection
- L3720 · Complete MCP tool reference
- L3724 · 1. Talking to Chief (4 tools)
- L3735 · Topics: talking to Chief
- L3745 · 2. Reading the workspace and team resources (6 tools)
- L3758 · 3. Capturing and refining todos (2 tools)
- L3767 · 4. Build conversations, dispatch, and gates (7 tools)
- L3781 · 5. Todo lifecycle and scheduled reruns (6 tools)
- L3794 · 6. GitHub repository inspection (3 tools)
- L3804 · 7. Team secrets and connections (7 tools, team admins only)
- L3818 · Secrets and connections
- L3826 · Common workflows and scenarios
- L3828 · Scenario 1: Orchestrate all of your work agents in one space through a personal AI assistant
- L3857 · Scenario 2: Turn emails, bug reports, and meeting notes from your personal assistant into todos
- L3865 · Scenario 3: Pair your personal assistant with scheduled reruns for morning briefings
- L3872 · Scenario 4: Stay in flow inside your local IDE (Claude Code, Cursor, VS Code, Codex)
- L3880 · Scenario 5: Push local `.env` secrets and MCP servers straight into your team
- L3887 · Troubleshooting and common errors
- L3899 · Where next

**https://todos.dev/docs/api-keys**（原文第 3908 行）

- L3910 · API keys
- L3916 · Create a key
- L3922 · Access
- L3937 · Enrolling a machine
- L3947 · Revoking
- L3953 · Handling
- L3959 · Where next

**https://todos.dev/docs/github**（原文第 3967 行）

- L3969 · GitHub
- L3975 · Connect an account
- L3988 · Connect a repository
- L3998 · Branches and pull requests
- L4017 · Revoked authorization
- L4023 · Where next

**https://todos.dev/docs/troubleshooting**（原文第 4031 行）

- L4033 · Troubleshooting
- L4041 · Models and providers
- L4043 · This model's provider is not configured for the team
- L4049 · The provider doesn't offer this model
- L4058 · The model service rejected the API key (401)
- L4062 · The model service address could not be reached (404)
- L4068 · Couldn't reach the model service
- L4072 · The model service is rate limiting requests (429)
- L4076 · This model is at capacity right now
- L4080 · The model service is out of quota
- L4084 · The model service doesn't accept the developer role
- L4090 · The model service rejected the request's parameters
- L4094 · The model request timed out
- L4098 · The model's response was cut off
- L4102 · The connection to the model service dropped mid-response
- L4108 · Repository
- L4110 · The repository could not be accessed (authentication failed)
- L4117 · Project has no repository connected, or machine CLI does not support its Git host
- L4122 · The machine can't reach GitHub
- L4126 · The workspace could not be prepared
- L4130 · workspaces dir not found
- L4134 · Machine and agent
- L4136 · The task's machine went offline
- L4146 · The task's machine was removed from the team
- L4150 · The task's machine stopped taking builds
- L4154 · The task was interrupted by a machine restart
- L4158 · The task's agent was removed
- L4162 · No machine can run this agent
- L4170 · The chosen machine can't run this
- L4174 · This machine belongs to another account
- L4178 · Reading errors
- L4188 · Where next

**https://todos.dev/docs/changelog**（原文第 4197 行）


### Changelog 的日期覆盖

共 147 个日期小节，从 2026-06-04 到 2026-10-29。以下为所有日期，原文第 4197 行起：

2026-10-29, 2026-10-28, 2026-10-27, 2026-10-26, 2026-10-25, 2026-10-24, 2026-10-23, 2026-10-22, 2026-10-21, 2026-10-20, 2026-10-19, 2026-10-18, 2026-10-17, 2026-10-16, 2026-10-15, 2026-10-14, 2026-10-13, 2026-10-12, 2026-10-11, 2026-10-10, 2026-10-09, 2026-10-08, 2026-10-07, 2026-10-06, 2026-10-05, 2026-10-04, 2026-10-03, 2026-10-02, 2026-10-01, 2026-09-30, 2026-09-29, 2026-09-28, 2026-09-27, 2026-09-26, 2026-09-25, 2026-09-24, 2026-09-23, 2026-09-22, 2026-09-21, 2026-09-20, 2026-09-19, 2026-09-18, 2026-09-17, 2026-09-16, 2026-09-15, 2026-09-14, 2026-09-13, 2026-09-12, 2026-09-10, 2026-09-09, 2026-09-08, 2026-09-07, 2026-09-06, 2026-09-05, 2026-09-04, 2026-09-03, 2026-09-02, 2026-09-01, 2026-08-31, 2026-08-30, 2026-08-29, 2026-08-28, 2026-08-27, 2026-08-26, 2026-08-25, 2026-08-24, 2026-08-23, 2026-08-22, 2026-08-21, 2026-08-20, 2026-08-19, 2026-08-18, 2026-08-17, 2026-08-16, 2026-08-15, 2026-08-14, 2026-08-13, 2026-08-12, 2026-08-11, 2026-08-10, 2026-08-09, 2026-08-08, 2026-08-07, 2026-08-06, 2026-08-05, 2026-08-04, 2026-08-03, 2026-08-02, 2026-08-01, 2026-07-31, 2026-07-30, 2026-07-29, 2026-07-28, 2026-07-27, 2026-07-26, 2026-07-25, 2026-07-24, 2026-07-23, 2026-07-22, 2026-07-21, 2026-07-20, 2026-07-19, 2026-07-18, 2026-07-17, 2026-07-16, 2026-07-15, 2026-07-14, 2026-07-13, 2026-07-12, 2026-07-11, 2026-07-10, 2026-07-09, 2026-07-08, 2026-07-07, 2026-07-06, 2026-07-05, 2026-07-04, 2026-07-03, 2026-07-02, 2026-07-01, 2026-06-30, 2026-06-29, 2026-06-28, 2026-06-27, 2026-06-26, 2026-06-25, 2026-06-24, 2026-06-23, 2026-06-22, 2026-06-21, 2026-06-20, 2026-06-19, 2026-06-18, 2026-06-17, 2026-06-16, 2026-06-15, 2026-06-14, 2026-06-13, 2026-06-12, 2026-06-11, 2026-06-10, 2026-06-09, 2026-06-08, 2026-06-07, 2026-06-06, 2026-06-05, 2026-06-04

### 验证界限

本报告完成了材料清点、版本比对、37 source 的规格归纳与静态路由核对。它不证明本地服务端、原 Electron 运行时、外部 CLI、MCP、Git 或模型调用已经运行通过。本地版本已在后续阶段开展构建、接口/持久化测试、桌面交互和本机包验证，证据记录在 VALIDATION.md；本静态报告本身仍不承担运行验收结论。
