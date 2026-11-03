<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="TaskHive — 本地优先的人机协作任务工作区：本地 Electron 应用、本地服务与数据、自带模型 Key">
</p>

**TaskHive** 是一个以 todo 为单位的「人类 + AI Agent」协作工作区：你描述任务、确认计划，Agent 在隔离的 Git worktree 里执行，改动经真实 Diff 与独立 AI 审核后由你把关合并。桌面应用、执行器、Git 工作树与 SQLite 数据在本机运行；模型请求发往你配置的服务商，授权的远程 MCP 也需要联网。不需要 Todos 账号与订阅，模型服务可能单独收费。

> 本项目是 [Todos](https://todos.dev) 桌面应用（v0.1.23）的**本地复刻学习项目**：按原版契约与样式自行重写，不接入其云端付费、账号与遥测。仅供个人学习使用，与 Todos 无关联。

## 界面与工作流

- **工作台**：左侧 Chief 对话流，右侧四列看板，任务经 SSE 实时更新
- **任务详情页**：对话、方案文档、真实 Diff 与运行历史都在一页
- **独立 AI 审核**：独立审核者以只读会话审阅计划与代码，意见进入任务对话，成功后原 Agent 自动修订
- **合并冲突自动解决**：冲突交由原 Agent 在私有工作树解决，生成新版 Diff 后回到人工关口，再次确认才落地
- **最新（2026-11-02）**：Chief 关注任务、只读自动汇报与本地通知中心

界面截图在各阶段验证时生成、未随仓库长期保存；以上能力以 [验证记录](docs/VALIDATION.md) 的实际验收范围为准。

## 工作机制

<p align="center">
  <img src="./assets/readme/architecture.svg" width="100%" alt="本地执行架构：Electron 桌面壳、回环本地服务、执行器子进程、用户自配模型、worktree 蜂房隔离与任务闭环">
</p>

- **进程边界**：窗口与系统能力只在 Electron main；renderer 经 preload 白名单桥接（`nodeIntegration:false`、`contextIsolation:true`）；本地服务只监听 `127.0.0.1`。
- **执行隔离**：每次任务运行在本机仓库检出独立 Git worktree，规划阶段只读，确认后才动笔；默认分支直到人工确认合并前保持原样。
- **确认与审阅**：默认流程为生成计划 → 确认 → 执行 → Diff 审阅 → 可选 AI 审核/修订 → 确认合并；冲突解决后生成新版 Diff，再次等待确认。Chief 可按用户明确批准调用计划确认工具；定时任务和显式跳过计划的运行直接执行，结束后停在 review。
- **能力边界**：未知接口返回 501，缺失资源返回 404，排除的云计费入口返回 410；少数只读兼容接口仍返回空数据，其含义与未实现项见 [接口契约](docs/API-CONTRACTS.md)。

任务队列在「设置 → 通用 → 任务队列与重试」配置：默认共享并发上限为 4，自动重试默认关闭，可设 0–3 次。实际模型轮次、Chief、已领取的工作区准备及合并保留位共用容量，等待任务不占位。暂停只阻止任务队列派发，不中止正在执行的任务，也不暂停 Chief 对话/只读汇报。等待任务退出后仍保存；已开始而被中断的轮次不会自动重放。机器单独设置的上限与全局取较小值。

## 当前状态

更新于 2026-11-02。阶段 2–4 的核心闭环已完成，阶段 5 的主要本地扩展与 macOS 本机打包已落地；剩余范围见下表和 [验证记录](docs/VALIDATION.md)。

| 阶段 | 内容 | 状态 |
| --- | --- | :---: |
| 2 | 桌面框架：Electron + 回环服务 + 桌面桥接 | ✅ |
| 2a | 前端重写：43 个路由，原版 Markdown 库与 DiceBear 头像、token/字体/文案 | ✅ |
| 3 | 本地数据：SQLite 持久化 + 项目/Todo/Agent/密钥等管理接口 + SSE | ✅ |
| 4·M1 | Chief 对话接通真实 pi 会话：流式输出、停止、历史、用量 | ✅ |
| 4·M2 | 任务执行闭环：worktree 隔离、计划确认、真实 Diff/快照、合并 | ✅ |
| 4 | Chief 团队工具：建/改/运行/确认/停止 Todo、审核与定时等 | ✅ |
| 4 | 独立 AI 审核、自动修订、合并冲突自动解决 | ✅ |
| 4 | 本地机器登记：机器页添加本机、桥接状态与接单开关 | ✅ |
| 4 | 问答卡（ask_user）：1–3 题、单选/多选/自填，回答开启下一轮 | ✅ |
| 4 | 执行中途插话（steer）：排队送达、撤回、中断 bash、held 保留 | ✅ |
| 5 | 定时任务：规则管理、时区计算、到期触发、Chief 定时工具 | ✅ |
| 5 | 默认技能、MCP stdio/HTTP 连接、授权密钥注入 | ✅¹ |
| 5 | Agent 记忆：工具、提示注入、编辑、版本与对比 | ✅ |
| 5 | 图片/文件附件：选择、粘贴、拖放、预览与模型输入 | ✅ |
| 5 | 本地 Git 文件夹关联、分支/文件树/提交历史与文件预览 | ✅ |
| 5 | 全部七类删除确认卡、核心输入卡、Build 与 Chief 回退 | ✅² |
| 5 | 加密备份恢复、macOS arm64 应用包与 ad-hoc 签名 | ✅³ |
| 5 | 持久任务队列、共享并发控制、暂停/取消与有限安全重试 | ✅ |
| 5 | Chief 任务关注、只读自动汇报、本地失败通知与未读管理 | ✅ |
| 5 | Chief 章程注入、独立压缩模型、故障回退与按模型记录摘要用量 | ✅ |
| 5 | 原版团队设置弹窗、本机自动登记、内嵌 Chief/项目创建与就绪检查（Pi） | ✅ |
| 5 | 外部 Runtime（Claude Code、Codex、DeepSeek Harness、ZCode）：探测、按机器开关、RuntimePicker 切换与下一轮交接、MCP 平台工具桥 | ✅⁴ |
| 后续 | 更多输入卡/预览、定时唤醒、任务主动联系 Chief、更多厂商/私有 MCP 联调 | 待做 |
| 后续 | Intel / Windows / Linux、升级卸载验证 | 待做 |

⁴ 已补齐登录 shell 环境、常见安装目录、认证变化检查、Codex 登录校验、备选运行配置与任务级选择，以及模型服务 Runtime 标签和订阅额度。真实 Claude Code 2.1.316 / Codex 0.166.0 已在开发版和 macOS 包内通过 Chief 续接/回退、规划 → 确认 → worktree 写文件 → 审阅；Pi ↔ Codex 切换及四个驱动的协议/工具桥/停止/回退使用确定性夹具回归。dsh 0.2.1-rc.5、ZCode 0.17.1 已能从桌面应用包探测到，各返回 57 个模型；尚未验证二者的真实模型对话。详见 [Runtime 检查与修复](docs/RUNTIME-CHECK-2026-11-02.md)。

¹ stdio 与 HTTP MCP 均已专项验证；现有 DeepSeek 配置的 `deepseek-flash` 已在开发服务与 macOS 打包版中实际调用公共 DeepWiki MCP，读取文件、生成计划并停在确认。其他厂商/模型、私有认证与 OAuth 尚未验证。

支持配置多个 Agent：可分别指定规划、执行、独立审核与 Chief 的 Agent，也可同时运行多个 Todo。可使用内置 Pi 或四个外部 Runtime；共享并发与持久队列不等于同一会话内多个 Agent 自治协作。

² 确认卡覆盖任务、Agent、密钥、技能、连接、模型服务与主题删除；输入卡支持设置密钥及更新团队。Chief 回退会同时截断对话与模型会话，已执行的资源操作会保留。原版库的精确版本未恢复，本地锁定兼容版本。

³ 仅供本机个人使用，未做 Developer ID 签名或公证；不公开分发。托管推送、云机器、OAuth 与 OTA 不在当前本地版范围内。

## 快速开始

要求 Node ≥ 24.15、npm，以及系统 Git（冲突预检需要 Git ≥ 2.38）。根工程和前端工程分别安装依赖：

```bash
npm install
npm --prefix src/renderer install
npm run dev        # 构建并启动 Electron 桌面应用
```

跑通第一个任务：

首次进入未完成设置的团队会打开「团队设置」。桌面版自动登记本机；在弹窗中添加 Pi 模型服务，或使用已安装并登录的外部 CLI；创建并自动绑定 Chief，再创建项目或进入已有项目。外部 CLI 可查看状态、版本、模型并按机器启用/关闭。弹窗可关闭，发送消息或启动任务前会重新检查就绪情况。

1. 在引导或「模型服务」配置任一 OpenAI 兼容 / Anthropic / Google 的 API Key；
2. 新建项目时选择「导入本地文件夹」，关联一个已有提交、工作区干净且检出分支的本机 Git 根目录；也可先建空项目，再在设置中绑定仓库；
3. 在团队中创建 Agent 并选择已配置的模型；创建 Todo、分配执行 Agent，在「开始」中选择「先做规划」；
4. 容量不足时等待排队，计划完成后点击「确认」，在变更面板查看真实 Diff；
5. 满意后完成任务；有代码变更时按完成对话框选择是否合并，也可先让独立 AI 审核者提一轮意见。

也可以先 `npm run build`，再不带窗口运行本地服务：`npm run server`，浏览器访问 `http://127.0.0.1:4317/app`。

本机打包：`npm run package`（macOS），产物为 `release/mac-arm64/TaskHive.app`。开发桌面版与打包版默认共用用户目录和 4317 端口，请先退出已运行的实例。具体签名、包体与平台限制见 [桌面说明](docs/DESKTOP.md)。

桌面数据默认在 macOS 的 `~/Library/Application Support/TaskHive/data`；独立服务默认在工程 `.data/`。可用 `TASKHIVE_DATA_DIR` 指定数据目录，桌面另支持 `TASKHIVE_USER_DATA`，端口可用 `TASKHIVE_PORT` 指定。设置 → 通用 → 数据提供密码加密备份与恢复；备份不含绑定的 Git 仓库或 worktree 文件，不能替代仓库自身的备份。

Chief 创建、启动或设定定时规则的任务会自动关注，也可在对话中要求「关注这个任务」。关注列表在「Chief 设置 → 关注与提醒」，可查看任务或取消关注；任务需要确认、失败或结束时，更新会保存到对应主题。自动汇报只读取状态，不能确认计划、运行或合并任务。「设置 → 通知」提供本地通知列表和已读操作；系统提醒依赖应用运行与系统权限，邮件和定时唤醒尚未接入。

在 macOS 点击窗口关闭按钮通常只是隐藏窗口，后台服务继续运行；真正退出应用（例如 Cmd+Q）才停止本地调度。退出后没有离线推送。

## 验证

2026-11-02 桌面 CLI 漏检修复后回归为 50/50 项测试、两项类型检查、完整构建和 43 路由冒烟通过；新增探测/环境回归、预设分阶段执行，以及 dsh/ZCode 的协议、续接、MCP、停止与检查点回退专项；`npm test` 只使用显式指定的 CLI 路径（`TASKHIVE_RUNTIME_DISCOVERY=override`），不会启动开发者本机的 CLI。此前：最新功能回归为 36/36 项测试、两项类型检查及完整构建通过，新增团队设置状态/API 保护与推荐模型测试。真实 Electron 引导验证本机自动登记、关闭后发送保留输入、Chief 默认值与绑定重试、内嵌项目和旧路由跳转。此前长对话测试已真实触发 pi 压缩；模型回复来自本地确定性端点，本轮未消耗真实厂商额度。详情及各轮包内复验见 [验证记录](docs/VALIDATION.md)。

macOS arm64 应用包已更新并通过签名检查；包内服务端/执行器再次通过新增专项，真实应用二进制的 Chief、回退、队列和关注通知重启冒烟通过。设置在下一次新 Chief 轮次生效；更换压缩模型不会立刻发起压缩。

```bash
npm run typecheck             # 根工程类型检查
npm run typecheck:renderer    # renderer 类型检查
npm test                      # unit + integration（最近完整验收为 50/50）
npm run build && npx electron tests/e2e/smoke-setup.cjs # 隔离数据的桌面引导
npm run test:routes           # 43 个路由渲染冒烟（Electron）
npm run test:e2e              # 桌面壳启动冒烟
npm run test:task             # 完整任务流程 + 渲染库/卡片/回退/关注/通知
npm run test:create-agent     # 新增 Agent 运行时和模型菜单：布局、鼠标滚动、选择和保存
node tests/e2e/smoke-packaged.mjs # 先打包，再验证包内执行、队列与关注重启恢复
npm run test:live             # 可选，读取已配置模型：真实厂商 + 公共 MCP
npm run test:live:packaged    # 可选，同样联调实际 macOS 应用包
npm run test:runtime:live     # 可选，真实 Claude/Codex 对话、回退与隔离任务
npm run test:runtime:live:packaged # 同一流程使用实际 macOS 应用包
```

默认集成测试使用真实 pi 子进程、临时 Git 仓库与确定性本地模型端点，不依赖外部服务或调用真实厂商。`test:live`、`test:live:packaged` 和 `test:runtime:live*` 是单独、主动运行的联网验收，会使用保存的模型密钥并可能产生 API 费用；只在临时数据和仓库中运行，读取 README 并查询公开的 TypeScript Wiki，不修改日常项目。先构建或打包，再运行相应命令。默认读取 macOS TaskHive 数据目录，可用 `TASKHIVE_LIVE_SOURCE_DIR`、`TASKHIVE_LIVE_PROVIDER_ID`、`TASKHIVE_LIVE_MODEL_ID` 指定已有配置；结果只回报工具名、关口及用量，不打印密钥。

## 目录结构

```text
taskhive/
├── src/
│   ├── main/          Electron 主进程（窗口、菜单、IPC、系统能力）
│   ├── preload/       contextBridge 白名单桥接
│   ├── renderer/      前端（独立 Expo 工程：43 路由 + 组件 + 主题 token）
│   ├── server/        本地服务（API、调度、Git、记忆、附件、回退、备份、SSE）
│   ├── executor/      执行器（服务端 fork 的子进程，内嵌 pi 运行时）
│   └── shared/        跨进程协议与常量
├── packages/          从原版 source map 恢复的共享逻辑与类型（带来源标注）
├── docs/              计划、契约、审计与验证记录；截图在 docs/screenshots/
├── tests/             unit / integration / e2e
└── scripts/           构建脚本
```

## 文档

- [docs/REPLICATION-PLAN.md](docs/REPLICATION-PLAN.md) — 复刻计划、目录约定与开发规则
- [docs/VALIDATION.md](docs/VALIDATION.md) — 各阶段实际验证记录与边界
- [docs/API-CONTRACTS.md](docs/API-CONTRACTS.md) — 按原版整理的请求/响应契约
- [docs/SOURCE-AUDIT.md](docs/SOURCE-AUDIT.md) — 来源审计：什么是源码事实、推断或缺失
- [docs/DESKTOP.md](docs/DESKTOP.md) — 桌面运行、打包及复用清单（原路径、SHA-256 与修改说明）
- [src/renderer/README.md](src/renderer/README.md) — 前端结构、构建与原版对照
- [docs/CLAUDE-SESSION-RECOVERY.md](docs/CLAUDE-SESSION-RECOVERY.md) — Claude Code 新会话续接背景与恢复边界

## 边界与说明

- **个人学习项目**：不对外分发、不提供服务、不商用；本仓库保持私有。
- Todos 产品与品牌归 todos.dev 所有，本项目与其无关联、未获授权；复用的原版代码与资源均保留来源标注（见 docs/DESKTOP.md 复用表）。
- 未附开源许可证，保留所有权利；第三方组件遵循其自身许可。

外部 CLI 验收使用现有 CLI 登录，不需要 Pi 服务商；默认运行 Claude Code 与 Codex，可用 `TASKHIVE_LIVE_RUNTIME=claude-code` 或 `codex` 单独运行，模型分别可用 `TASKHIVE_LIVE_CLAUDE_MODEL` / `TASKHIVE_LIVE_CODEX_MODEL` 指定。临时任务只创建 `result.txt`，停在审阅，不合并；不修改日常项目。
