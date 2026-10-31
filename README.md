<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="TaskHive — 本地优先的人机协作任务工作区：本地 Electron 应用、本地服务与数据、自带模型 Key">
</p>

**TaskHive** 是一个以 todo 为单位的「人类 + AI Agent」协作工作区：你描述任务、确认计划，Agent 在隔离的 Git worktree 里执行，改动经真实 Diff 与独立 AI 审核后由你把关合并。一切都在本机运行 —— 本地 Electron 应用、回环服务、SQLite 存储、你自己配置的模型 Key，无需账号与订阅。

> 本项目是 [Todos](https://todos.dev) 桌面应用（v0.1.23）的**本地复刻学习项目**：按原版契约与样式自行重写，不接入其云端付费、账号与遥测。仅供个人学习使用，与 Todos 无关联。

## 界面

真实运行截图（数据为本机测试任务）：

<p align="center">
  <img src="./docs/screenshots/phase-c-local-workspace.png" width="100%" alt="工作台：左侧 Chief 对话流，右侧四列看板，任务经 SSE 实时更新">
</p>

**任务详情页** —— 对话、方案文档、真实 Diff 与运行历史都在一页：

<p align="center">
  <img src="./docs/screenshots/phase4-milestone2-task.png" width="100%" alt="任务详情：计划确认后执行，右侧变更面板显示 v3 版本 Diff（+2 −1）">
</p>

**独立 AI 审核** 与 **合并冲突自动解决**：

<table>
  <tr>
    <td width="50%" align="center"><img src="./docs/screenshots/phase4-ai-review-live.png" width="100%" alt="AI 审核进行中：独立审核者以只读会话审阅计划与代码，意见进入对话"><br /><sub>AI 审核进行中（独立只读会话）</sub></td>
    <td width="50%" align="center"><img src="./docs/screenshots/phase4-merge-resolution.png" width="100%" alt="合并冲突解决：Agent 在私有工作树解决冲突后生成新版 Diff，等待再次人工确认"><br /><sub>冲突自动解决后回到人工关口</sub></td>
  </tr>
</table>

## 工作机制

<p align="center">
  <img src="./assets/readme/architecture.svg" width="100%" alt="本地执行架构：Electron 桌面壳、回环本地服务、执行器子进程、用户自配模型、worktree 蜂房隔离与任务闭环">
</p>

- **进程边界**：窗口与系统能力只在 Electron main；renderer 经 preload 白名单桥接（`nodeIntegration:false`、`contextIsolation:true`）；本地服务只监听 `127.0.0.1`。
- **执行隔离**：每次任务运行在本机仓库检出独立 Git worktree，规划阶段只读，确认后才动笔；默认分支直到人工确认合并前保持原样。
- **人工关口**：生成计划 → 确认 → 执行 → Diff 审阅 → AI 审核 → 修订/解冲突 → 再确认 → 合并，两道靛蓝关口都必须由人按下。
- **诚实降级**：未实现的接口明确返回 501，缺失资源 404，不用空成功或演示回复冒充真实执行。

## 当前状态

| 阶段 | 内容 | 状态 |
| --- | --- | :---: |
| 2 | 桌面框架：Electron + 回环服务 + 桌面桥接 | ✅ |
| 2a | 前端重写：43 个路由全部真实页面，token/字体/文案对齐原版 | ✅ |
| 3 | 本地数据：SQLite 持久化 + 项目/Todo/Agent/密钥等管理接口 + SSE | ✅ |
| 4·M1 | Chief 对话接通真实 pi 会话：流式输出、停止、历史、用量 | ✅ |
| 4·M2 | 任务执行闭环：worktree 隔离、计划确认、真实 Diff/快照、合并 | ✅ |
| 4 | Chief 团队工具：建/改/运行/确认/停止 Todo 等 13 个 | ✅ |
| 4 | 独立 AI 审核、自动修订、合并冲突自动解决 | ✅ |
| 4 | 本地机器登记：机器页添加本机、桥接状态与接单开关 | ✅ |
| 4 | 问答卡（ask_user）：1–3 题、单选/多选/自填，回答开启下一轮 | ✅ |
| 4 | 执行中途插话（steer）：排队送达、撤回、中断 bash、held 保留 | ✅ |
| 5 | 批量队列、定时触发、MCP、托管推送、自动重试 | 🔜 |
| 5 | 安装包打包、签名、备份恢复与跨平台验证 | 🔜 |

## 快速开始

要求 Node ≥ 24.15（Electron 与 npm 依赖由脚本自动拉取）：

```bash
npm install
npm run dev        # 构建并启动 Electron 桌面应用
```

跑通第一个任务：

1. 在「模型服务」配置任一 OpenAI 兼容 / Anthropic / Google 的 API Key；
2. 新建项目并在设置里绑定一个**已有至少一条提交**的本机 Git 仓库；
3. 创建 Todo、选择执行 Agent，点「生成计划」；
4. 阅读计划后「确认计划并执行」，在变更面板查看真实 Diff；
5. 满意后「标记完成」合并，或让独立 AI 审核者先提一轮意见。

也可以不带窗口运行本地服务：`npm run server`。

## 验证

每轮变更按 [docs/VALIDATION.md](docs/VALIDATION.md) 记录实际验证范围与已知缺口：

```bash
npm run typecheck             # 根 + renderer 类型检查
npm test                      # unit + integration（当前 22 项）
npm run test:routes           # 43 个路由渲染冒烟（Electron）
npm run test:e2e              # 桌面壳启动冒烟
npm run test:task             # 完整任务流程 e2e
```

集成测试启动真实 pi 子进程、临时 Git 仓库与确定性本地模型端点 —— Git、文件、IPC、SSE、数据库与界面均为真实实现；未调用真实厂商，也不把测试通过声称为厂商连通验收。

## 目录结构

```text
taskhive/
├── src/
│   ├── main/          Electron 主进程（窗口、菜单、IPC、系统能力）
│   ├── preload/       contextBridge 白名单桥接
│   ├── renderer/      前端（独立 Expo 工程：43 路由 + 组件 + 主题 token）
│   ├── server/        本地回环服务（API、调度、worktree、SSE）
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
- [docs/DESKTOP.md](docs/DESKTOP.md) — 桌面壳复用清单（原路径、SHA-256 与修改说明）

## 边界与说明

- **个人学习项目**：不对外分发、不提供服务、不商用；本仓库保持私有。
- Todos 产品与品牌归 todos.dev 所有，本项目与其无关联、未获授权；复用的原版代码与资源均保留来源标注（见 docs/DESKTOP.md 复用表）。
- 未附开源许可证，保留所有权利；第三方组件遵循其自身许可。
