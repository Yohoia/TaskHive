# Claude Code：TaskHive 会话续接资料

请把这份资料作为新的任务背景。先用两三句话确认项目状态，然后等待用户下一条指令；不要自动执行命令、修改文件或继续页面设计。

## 用户的项目目标

- 项目根目录：`/Users/huangshui/Desktop/TaskHive`。
- 产品源码目录：`taskhive/`。`todos/` 和 `executor/` 是已整理的原版资料与可复用代码，不是新的交付目录。
- 构建本地版 TaskHive：使用本地服务端，不依赖原版 Todos 账号、订阅、付费云功能。
- 保留原版技术栈：Electron、TypeScript、本地 Node/Next 服务、Expo/React Native Web 前端。
- 能复用恢复的源码与共享逻辑就直接复用，避免重复实现。遵循项目 `docs/REPLICATION-PLAN.md` 中的目录、进程边界与实现约定。
- 页面优化和重新设计目前暂停；不要自动开展 UI 改版。

## 已核对的开发进度（2026-11-02）

- 阶段 2–4 核心范围已完成：Electron、本地 Next/Node 服务、SQLite、43 个自写前端路由，Chief 真实 pi 会话与团队工具。
- Todo 已贯通规划、确认、独立 worktree 执行、真实 Diff、独立 AI 审核、自动修订、冲突解决和人工确认合并；问答卡与执行中插话已实现。
- 阶段 5 已有定时触发、默认技能/MCP/密钥注入、Agent 记忆、图片/文件附件、本地 Git 关联与仓库浏览、七类删除确认卡、核心输入卡、Build 与 Chief 检查点回退、加密备份恢复。
- macOS arm64 本机应用包在 `taskhive/release/mac-arm64/TaskHive.app`，ad-hoc 签名，不用 asar；其他平台、Developer ID 公证与升级卸载未验证。
- 最近完整测试为 33/33，根与 renderer 类型检查及完整构建通过。此前 43/43 路由、桌面流程和包内执行/备份恢复有独立记录。默认模型回复由本地确定性端点控制；另有 `test:live` / `test:live:packaged` 实际验证 DeepSeek `deepseek-flash` + 公共 DeepWiki 只读规划。HTTP MCP 专项已覆盖；其他模型/私有 MCP/OAuth 未验证。
- 持久任务队列已完成：`taskQueue.ts` + SQLite，等待任务重启保留；全局默认并发 4、重试默认 0（可设 0–3），配置入口为设置 → 通用。只对没有输出、工具和文件修改的瞬时模型错误重试，间隔 2/4/8 秒；不自动批准或合并，运行中断仍需手工处理。
- HTTP MCP 新测试为 `tests/integration/mcp-http.test.mjs`；停止修复在 `src/executor/mcp.ts`，先等待取消消息发送（最多 1 秒）再关闭，且工具列表支持停止信号。live 脚本在 `tests/e2e/smoke-live.mjs`，需主动运行，会使用真实模型额度；不写入日常项目或配置。
- 2026-11-02 新增 Chief 关注/本地通知：`followups.ts` 持久保存 watch/cursor/notification/outbox；自动汇报仅可读，不附加 MCP/密钥/附件或操作工具。UI 在 Chief 设置 → 关注与提醒、设置 → 通知；应用关闭期间无远程投递/邮件。`followups.test.mjs` 验证重启与不重放，普通任务与 Chief 工具集成继续复用。32 项测试、桌面完整流程、包内关注重启/继续汇报和签名检查通过；OS 横幅未人工验收。macOS 关闭窗口是隐藏，不等于退出；Cmd+Q 退出后才停止本地调度。
- 当前支持配置多个 Agent，分别用于规划、执行、审核与 Chief；多个 Todo 受默认 4 个共享并发位约束，实际运行时只有 pi，不是同会话内多 Agent 自治协作。
- 文档核对发现的执行缺口已补齐：api 将 Chief 章程/压缩模型传给 startChiefTurn，章程追加系统提示；executor/compaction.ts 通过 pi 的 session_before_compact/compact 接入摘要模型。下一次新轮次读取设置，旧主题与自动汇报也适用；后者的只读权限不变。默认/故障回退主模型，用户取消不启动回退，成功摘要用量按实际模型单列。
- 剩余重点：定时唤醒/任务主动联系 Chief、更多输入卡与预览、更多厂商/私有 MCP 联调。托管推送、云登录、云机器、支付、OAuth 和 OTA 不在当前本地版范围。
- 本轮已重跑类型检查、完整构建和 33/33 测试，新增 chief-settings.test.mjs 用真实 pi 长对话验证摘要模型、重启、续接、回退及取消；documents 测试验证 update_team 卡改章程立即影响下一轮。使用隔离本地模型，不调用真实厂商额度；最新应用包复验见 VALIDATION.md。
- 最新事实以当前代码和 [VALIDATION.md](VALIDATION.md) 的“当前状态与验收范围”“当前边界”为准。历史阶段中的“尚未实现”只描述当时状态；43 个路由能渲染不等于 43 个功能全部完成。
- 从 `taskhive/` 执行命令；根与 renderer 需分别安装依赖。用法见 [README.md](../README.md)。Markdown 已采用 react-native-marked + marked，头像使用 DiceBear 的十种风格；原版精确版本未恢复。本轮功能验收见 VALIDATION.md。

## 原会话与恢复边界

- 原会话 ID：`be37db29-c2dd-4788-9031-539f36e263d0`。
- 原会话记录仍保留在 Claude Code 的原位置，没有清空、修改或删除。
- 该历史记录包含 QA Hub 拒绝 historical thinking signature 的 400 错误。本资料不携带旧的 thinking、signature、工具调用重放、密钥或原始 API 请求。
- 这是一份文字检查点，不等价于逐条迁移完整旧会话。需要细节时读当前项目文件，不能猜测之前的执行结果。

## 如何使用这份资料

从产品源码目录运行 `sh scripts/recover-claude-session.sh --check` 检查 Claude Code 命令与本资料可读性；不带 `--check` 会在上层工作区启动一个新的 Claude Code 会话并传入本文，不重放旧签名历史。该检查不验证模型服务或项目功能。原会话的保留情况是此前恢复时的记录，本次文档对齐未重新检查 Claude Code 的外部数据目录。
