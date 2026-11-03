# Todos Chief Runtime 切换机制核查

核查日期：2026-11-02。目的：为 TaskHive 接入可切换的 Chief Runtime 确定原版契约。本轮只增加此分析文档，没有修改执行逻辑、Agent 配置或用户数据。

## 证据范围

- 本地已提取 Todos 桌面客户端 v0.1.23 的前端 bundle，以及 `@todos-dev/cli` 执行端整理产物。版本来源见 [Todos 产物说明](/Users/huangshui/Desktop/TaskHive/todos/README.md:3)。
- 前端文件 SHA-256：`cb698e30f9ff9fd125f12631bde39a107ec17f4d4e487bcce7a2f715d1a6c7c2`。
- 执行端 `machine-dist.js` SHA-256：`dcce0e9abf4fc6c3ad5cbd6989874ac8ca874fe0b108629ab83650eb1d5b78c5`。
- REA 静态分析 Evidence：`ev_661a32ffed1036c611f35acc20e39792a8ed1d80e392dcfa22d0b3cbc67be55d`。选定执行端文件完整解析；语义图受保留上限限制，不能用其未展示的边证明功能不存在。完整记录保存在 `/tmp/taskhive-todos-chief-runtime-evidence-20261102.json`。
- 下述代码行为来自静态读取，不代表已在原版账户中实际切换并验证。未取得原版云端完整服务源码，未把云端事务和摘要算法当作已观察事实。

## 1. Runtime 属于 Agent，Chief 保存 Agent 引用

Chief 的 Agent 标签页显示：Agent → Runtime → Model → Thinking → Machine。管理员看到 RuntimePicker，非管理员看到只读名称。

切换入口：`ChiefSettings` 的 `onRuntimeChange` → `He` → `useRuntimeSwitch` → `Be`。`Be` 对绑定 Agent 发起 PATCH：

```text
PATCH /api/teams/{teamId}/agents/{agentId}
{
  runtime: 目标 Runtime,
  provider: 对应 provider,
  modelId: 对应模型,
  thinkingLevel: null
}
```

当 `thinkingLevel` 被清空时，还会 PATCH Chief 的 Agent 引用，清空 Chief 自己保存的思考档位覆盖，随后刷新 Chief 和成员列表。

所以这里修改的是共享 Agent 的默认配置。该 Agent 同时参与其他对话时，那些对话也会在后续回合使用新的默认配置；不能把它理解成只属于某个 Chief 主题的局部开关。已有任务的显式备选配置是另一层配置，不能被笼统覆盖。

来源：[PATCH Agent 与 Chief](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:164537)、[Runtime 切换回调](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:164615)、[Runtime 控件](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:165358)。

## 2. 先解析可用模型，再确认切换

`useRuntimeSwitch` 的行为：

1. 选择外部 Runtime 时，从机器上报的 `externalRuntimeCatalog` 中取第一个模型，构造 `provider = runtime`、`modelId = model.id`。
2. 切回 Pi 时，从团队 `/api/teams/{id}/models` 返回的模型（即团队配置的 Pi 服务商）取第一个的 provider / modelId（ChiefSettings 中 `xe = ue.data.models`，entry:164443）。
3. 没有模型时显示错误 `runtime_switch_no_models`（“Add a model provider under Resources › Providers first.”），不提交切换。Pi 是内置运行时，始终存在，但默认没有服务商，所以团队可以只用外部 Runtime，切回 Pi 时才会遇到这个错误。引导规则见 [团队设置引导](ONBOARDING-SETUP-GAP.md)。
4. 展示切换确认；取消返回 null，确认返回 runtime / provider / modelId / thinkingLevel 四个字段。

它不是只修改 runtime 字段，也不会把旧 Runtime 的模型 ID 和思考档位原样带过去。确认后可以再选择目标 Runtime 的其他模型。

模型目录按机器探测时间由新到旧合并，以模型 ID 去重，默认排除被关闭的 Runtime。RuntimePicker 把无可用机器的 Runtime 置灰，区分未登录与无机器支持。底层契约仅在明确探测到 `signed_out` 时认定未登录，未探测或探测失败不等价于未登录。

来源：[useRuntimeSwitch](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:165671)、[目录合并](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:70849)、[可用性控件](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:128118)、[机器可用性契约](/Users/huangshui/Desktop/TaskHive/todos/desktop/packages/types/src/index.ts:4879)。

## 3. 下一轮交接，原生 Session 重新建立

原版确认文案明确说明：该 Agent 的对话在下一轮交接，新 Runtime 从新 Session 开始，通过历史摘要继续；任务工作区继续使用原分支。Chief 没有任务工作树，不能把“继续原分支”生搬到 Chief 对话本身。

共享类型提供了相应数据模型：

```ts
interface ConversationSession {
  id: string;
  runtime: AgentRuntime;
  openedAt: number;
}
```

- Build 与 ChiefThread 都保存当前 `session`。
- Runtime 交接替换当前 Session 对象，分配新 ID；旧 ID 不被改写。
- 执行载荷独立携带 `conversationId`、`sessionId`、`runtime`。会话身份不再直接等于对话身份。
- 每轮记录 `sessionId` 与 `sessionLeafEntryId`，避免把一个 Runtime 的回退叶节点用在另一原生 Session 上。
- 旧 Session 的完整记录保留，界面历史不因换 Runtime 被删除。

应按这个契约设计 Pi → Codex → Pi：再次切回仍是新的交接，不能直接继续最初那份已经过时的 Pi 内部上下文。该项需要在 TaskHive 实现中做行为验证。

来源：[切换确认文案](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js:91849)、[Session 契约](/Users/huangshui/Desktop/TaskHive/todos/desktop/packages/types/src/index.ts:1940)、[ChiefThread](/Users/huangshui/Desktop/TaskHive/todos/desktop/packages/types/src/index.ts:2180)、[执行载荷身份](/Users/huangshui/Desktop/TaskHive/todos/desktop/packages/types/src/index.ts:4457)、[每轮 Session 记录](/Users/huangshui/Desktop/TaskHive/todos/desktop/packages/types/src/index.ts:4028)。

**尚未确认**：云端如何生成交接摘要、使用哪个模型、截取多少历史、如何原子提交配置和 Session 变更。前端文案与类型证明交接契约，不能据此声称取得这些云端实现。

## 4. 执行端按 Runtime 分发

执行端 `runStep` 在进入 Pi 初始化之前检查 `step.runtime`：有值就查 `EXTERNAL_RUNTIMES`，调用对应 `turn`；不认识的值报错；没有外部 runtime 时进入 Pi。

注册表每种 Runtime 分别提供 `bin`、`turn`、`restore`、`usage`，部分还提供 `signIn`。例如：

- Claude Code：使用 Claude Agent SDK，指定本机 Claude 可执行文件，建立或恢复其原生 Session。
- Codex：启动本机 Codex app-server，通过 `thread/start` / `thread/resume` 与原生线程交互。
- 公共 `runExternalTurn` 处理工作区准备、流式事件、取消、插话、结果、检查点和延后备份；具体协议仍由各驱动适配。

这条分支没有进入 Pi 的 `createAgentSession`，因此外部 Runtime 的模型和工具循环并非由 Pi 托管。

来源：[运行分发](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:25010)、[注册表](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:24746)、[公共外部回合](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:7302)、[Claude 驱动](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:7762)、[Codex 驱动](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:9029)。

## 5. Chief 的平台工具通过 MCP 接入

`stageToolsBridge` 将当轮允许的 `remoteTools` 和少数本机桥接工具整理成临时工具清单，再启动 `tds mcp-bridge`，提供 stdio MCP 服务。外部 Runtime 把它作为名为 `tds` 的 MCP Server 接入。

```text
外部 Runtime
  → MCP tools/list / tools/call
  → 本机工具桥
  → /api/machine/tool/{stepId}
  → Todos 平台工具处理
```

这让建任务、派发、查看进度、记忆等平台能力可以共享，而不必在每种 Runtime 中重写业务逻辑。工具可用范围来自当轮清单，账号凭证和 Runtime 本身的用户配置隔离则由各驱动处理。

不能据此认定所有外部 Runtime 已具备相同的操作系统隔离。比如当前捕获的 Claude / Codex 驱动有较宽的原生执行权限选项；Chief 的实际工具限制还取决于服务端组装的载荷。TaskHive 不应把“工具桥有白名单”当成“外部 CLI 所有原生文件工具都已被禁用”的证明。

来源：[桥接清单与启动](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:4658)、[MCP 服务](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:4748)、[回传平台工具](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:2960)、[Claude 注入 MCP](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:7798)。

## 6. 哪些状态保持，哪些能力分别适配

| 项目 | 原版契约或代码依据 |
| --- | --- |
| Chief 章程、主题、看板 | 平台数据，切 Runtime 不等于更换 Chief 或删除历史 |
| Agent 记忆 | 跟随 Agent；仅换 Runtime 不更换 Agent 身份，切换绑定 Agent 才换记忆存储 |
| 当前执行中的回合 | 确认文案约定下一轮交接，不进行运行中引擎热替换 |
| Pi 的手动 Compact | 执行端明确拒绝 external-runtime 的该模式；外部 CLI 使用自己的上下文压缩 |
| Session 回退 | 需要 runtime / sessionId / checkpoint 对齐，不能直接截断 Pi JSONL 处理所有 Runtime |
| 模型与思考档位 | 目标 Runtime 自己的目录和档位，切换先清空不兼容档位 |

来源：[Chief 上下文与记忆](/Users/huangshui/Desktop/TaskHive/todos/web-remote/llms-full.txt:956)、[外部手动压缩分支](/Users/huangshui/Desktop/TaskHive/todos/machine-beautified/machine-dist.js:25031)。

## 7. 对照 TaskHive 的实际缺口

| 层次 | 当前 TaskHive | 必须补齐的内容 |
| --- | --- | --- |
| Chief 设置 | Runtime 只读显示，模型切换已有 PATCH Agent 路径 | RuntimePicker、可用性、确认、联合更新模型与思考档位 |
| 机器与模型 | 本机 Pi 执行器状态；模型来自团队 providers | 外部 CLI 路径、状态、版本、模型目录及按 Runtime 的可用性 |
| 配置解析 | `modelConfigFor` 必须找到团队 provider | 区分 Pi provider 与外部 CLI 模型；不能要求后者先建 Pi provider |
| 执行协议 | 本地 ExecutorStep 没有 runtime / 独立 sessionId | 每轮显式配置、原生 Session 身份、统一事件与结果 |
| 执行实现 | 直接加载 Pi SDK | 保留 Pi 适配器，接入外部 Runtime 注册表和驱动 |
| 平台工具 | `remoteTools` 直接转成 Pi customTools，经 IPC 回服务端 | 外部可用的 MCP 桥，共享现有工具处理与确认关口 |
| 会话与回退 | Chief 路径固定 `pi/sessions/{threadId}` | 原生会话隔离、交接摘要、运行记录关联与 Runtime 专属回退 |
| 压缩与统计 | 以 Pi 能力为前提 | 显式能力声明；无对应能力时不给出虚假的统一入口 |

相关文件：[Chief 配置辅助](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/lib/chief.ts:27)、[Chief 设置页](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/app/chief/settings.tsx:139)、[Runtime 只读行](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/components/chief/ChiefAgentCard.tsx:48)、[模型配置解析](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/runs.ts:367)、[Chief 回合](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/runs.ts:457)、[执行协议](/Users/huangshui/Desktop/TaskHive/taskhive/src/shared/executor.ts:54)、[工具桥接](/Users/huangshui/Desktop/TaskHive/taskhive/src/executor/index.ts:77)、[Chief 回退](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/restore.ts:187)。

共享 `packages/types/src/index.ts` 已带有 ConversationSession 等原版声明，但不能将类型存在视为本地运行路径已经实现。应优先让本地实现消费一致契约，避免另造冲突的数据模型。

## 8. 后续改造顺序与验证边界

1. 建立 Runtime 配置解析和能力接口，将现有 Pi 路径封装为默认驱动，先保持其现有行为。
2. 增加本机外部 Runtime 探测、模型目录和严格的配置校验。
3. 建立 runtime / sessionId / 交接摘要的持久化模型，保留原始历史及每轮执行记录。
4. 增加第一个外部驱动与 MCP 平台工具桥，跑通真实 Chief 工具和提问确认流程。
5. 接入 Chief 的 Runtime 控件、模型重选和下一轮生效提示。
6. 再逐项适配其他执行角色、回退、插话、压缩和统计，按能力显示入口。

第一阶段必须验证：Pi ↔ 外部 Runtime 来回切换；多个 Chief 主题分别交接；重启后恢复；明确签出或缺失 CLI 的拒绝；提问后停止并在回答后续接；正在运行的回合使用原配置；同一个 Agent 参与其他任务时的影响；旧 Session 的叶节点不会应用到新 Session；Pi 原有执行、确认、停止与回退没有退化。

云端摘要实现与事务机制仍是未知部分，后续 TaskHive 的实现需要明确标为本地设计选择，再通过行为测试验证，不冒称逐行复刻原版私有服务端。

## 9. 本地交接设计（TaskHive 自行设计）

以下内容没有原版源码对照，是本地设计选择。前提：团队可能完全没有 Pi 服务商，所以交接不能依赖 Pi 模型。

### 9.1 切换只改配置，交接留到下一轮

- 切换时在一个事务里更新 Agent 的 `runtime / provider / modelId / thinkingLevel`，并清掉 Chief 的思考档位覆盖。原版是前端连发两次 PATCH，本地合成一次提交。服务端校验 `modelId` 属于目标 Runtime 的模型目录。
- 每个对话在自己下一轮开始时，比较 `thread.session.runtime` 与 Agent 当前 runtime，不一致才交接。只换模型、不换 Runtime 时沿用原 Session。
- 好处：与原版文案“在下一轮交接”一致；各主题各自交接，不需要跨主题事务（`activeRunOf(thread.id)` 已保证同一主题同时只有一轮）；不再使用的主题不产生摘要开销；正在运行的回合使用开始时固定下来的配置。

### 9.2 摘要来源与生成

- 来源用 TaskHive 自己的 `messages`（用户消息、回复、插话、提问回答、失败回合），不解析各 Runtime 的原生记录。
- Chief 的平台工具都经 `remoteTools` 由服务端 `onTool` 处理，服务端能看到参数和结果。按回合记录一份精简工具记录（工具名、关键参数、结果摘要），交接摘要一并带上。Agent 自己的 MCP 连接在执行端运行，服务端看不到，摘要末尾提示 Chief 用工具重新查询当前状态。
- 章程、记忆、看板不放进摘要：章程每轮在 `appendSystemPrompt` 中注入，记忆和看板通过工具读取。
- 固定部分（主路径，必须总能生成）：预算内的最近消息原文和工具记录，按时间排序并标注类型。
- 可选部分：团队有可用 Pi 模型（Chief 的 `compactionModel` 优先）时，用 LLM 概括超出预算的更早部分；生成失败或没有 Pi 模型时，写明“更早的 N 条消息未包含”并附第一条用户消息。概括结果缓存在 Session 上并记录覆盖到的消息，下次交接只补新增部分。
- 摘要放在新 Session 第一轮 prompt 之前作为上下文块，不放进 system prompt，避免外部 CLI 恢复 Session 时重复注入。

### 9.3 提交：原生 Session 建立后再切指针

原生 Session 由执行端创建，不在 SQLite 事务内，所以分两步：

1. 回合开始时，在 thread 上写 `pendingSession = {id: 新 uuid, runtime, handoffFrom: 旧 sessionId}`，`thread.session` 仍指向旧 Session。
2. 执行端报告原生 Session 已建立后，在同一事务里写 assistant 消息（带 `sessionId`、`sessionLeafEntryId`），把 `pendingSession` 移入 `session`，旧 Session 移入 `pastSessions`。
3. Session 建立前失败（CLI 缺失、未登录、启动失败）：清掉 `pendingSession`，指针不动，下一轮重新交接。
4. Session 建立后回合失败或被取消：照常切换指针，原生 Session 中已有摘要和部分内容。
5. 启动时清理残留的 `pendingSession`。

规则：`thread.session` 只指向原生端确实存在的 Session。现有 [startChiefTurn 完成回调](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/runs.ts:503) 分两次写消息和 thread，需要合进一个事务。

单用户本地版先用 thread 字段（`session`、`pendingSession`、`pastSessions`），不建独立的 `sessions` 集合；Build 采用同一规则或需要单独查询 Session 时再拆分。

### 9.4 旧数据与回退

- 现有主题视为一条旧 Pi Session：`{id: thread.id, runtime: 'pi'}`，目录仍为 `pi/sessions/{threadId}`，不迁移文件。新 Session 放在 `sessions/{runtime}/{sessionId}`。
- 同一 Session 内回退沿用各 Runtime 自己的机制。
- 跨 Session 回退不恢复过时的原生 Session，而是用截至目标消息的记录开新 Session（与原版类型注释 “a cross-session rewind REPLACES it” 一致）。
- Pi → Codex → Pi 时，第二次回到 Pi 也是新的交接，不继续最初那份 Pi Session。

### 9.5 考虑过的替代方案

- **每轮从记录重建上下文，不保留原生 Session**：状态最简单，跨 Session 回退等于截断。但每轮都重发全部历史，用不上各 CLI 的上下文压缩和 prompt 缓存，Chief 长对话下成本过高，未采用。
- **切换时立即为所有主题生成摘要**：第一轮没有额外延迟，但要处理大量不再使用的主题，且切换操作变成跨主题的长事务，未采用。若以后切换频繁且要求第一轮无延迟，可以后台为最近活跃主题预生成摘要，回合开始时使用仍有效的缓存。

### 9.6 已知不足与验证

- 切换后第一轮有生成摘要的延迟，使用 LLM 概括时更明显。
- 原生 Session 建立后、报告之前执行端崩溃，会留下无人引用的原生目录，需要定期清理。
- Build 有工作树和分支，规则是否直接适用尚未核对。

需要验证：Pi ↔ 外部 Runtime 来回切换；第一轮在 Session 建立前失败后重试；第一轮被取消；重启后清理 `pendingSession`；跨 Session 回退；多个主题分别交接；团队没有 Pi 服务商时只用固定摘要。

## 10. 实施记录（2026-11-02）

接入四个外部 Runtime：Claude Code、Codex、DeepSeek Harness（`dsh`）、ZCode（`packages/core/src/runtime.ts`）。其余原版 Runtime 不列出。

### 10.1 与原版一致的部分

- **模型目录分开**：`/api/teams/:id/models` 只返回 Pi 服务商的模型；外部模型来自机器上报的 `runtimeUsage`，前端按原版 `externalRuntimeCatalog` 合并（按探测时间由新到旧、按 id 去重、排除本机关闭和未登录）。
- **探测**：`src/runtime/probe.ts` 检测安装、版本、登录和模型列表；后台运行，启动、登记本机时各一次，之后每 5 分钟一次；需要读数的请求（发消息、启动任务、把 Agent 改到外部 Runtime）才等待进行中的探测。只有明确的 `signed_out` 算未登录。
- **切换入口**：Chief 设置和 Agent 详情页的 RuntimePicker（无可用机器的置灰，区分"未登录"和"无可用机器"），选中后按 `useRuntimeSwitch` 取目标 Runtime 的第一个模型、弹确认框，再 PATCH `{runtime, provider, modelId, thinkingLevel: null}`；服务端在 Runtime 变化时同一请求里清掉 Chief 的思考档位覆盖。同一 Runtime 内换模型时，外部 Runtime 在新模型也支持时保留思考档位。创建 Agent 也可以选 Runtime；引导里创建 Chief 的默认值先取可运行的外部 Runtime。
- **校验**：服务端只在 Runtime / provider / modelId 变化时校验；错误码为 `runtime_not_supported`、`runtime_not_installed`、`runtime_disabled`、`runtime_signed_out`、`runtime_unavailable`、`runtime_model_unavailable`。
- **机器页**：每个 Runtime 显示状态、版本、模型数和开关；关闭后该 Runtime 不再在本机运行，也不再提供模型。
- **执行**：`ExecutorStep.runtime` 有值就走 `src/executor/external.ts`，否则走 Pi。平台工具经 `toolBridge.ts`（本机随机端口加一次性令牌）和 `mcpBridge.ts`（stdio MCP）交给 CLI，服务端原有的权限和确认关口不变。

### 10.2 本地设计（对照第 9 节）

- **交接**按第 9.1、9.3 节：下一轮才交接；`pendingRuntimeSessions` 在原生 Session 建立后才转正，旧 Session 移入 `pastRuntimeSessions`。没有建立就不切换，下一轮重新交接；残留的 `pending` 会被下一轮覆盖。
- **摘要**只实现了第 9.2 节的固定部分：最近 48,000 字符的消息原文，末尾提示"工具结果未包含、请用工具重新查询状态"。工具调用记录和 LLM 概括没有做。
- **Session 字段**放在 thread / build 上（`runtimeSessions`、`pendingRuntimeSessions`、`pastRuntimeSessions`），没有单独的集合。现有 Pi 对话沿用旧 Session（`{conversationId}:{track}`）和旧目录。
- **回退**：Chief 同一 Session 内用各 Runtime 的原生回退（Codex `thread/revert`，Claude `resumeSessionAt`，dsh / ZCode 复制检查点）；跨 Session 回退重新交接。任务（Build）上外部 Runtime 的 Session，或交接后新建的 Pi Session，回退时只回退代码，下一轮开新 Session；只有旧路径的 Pi 会话文件原地截断。

### 10.3 后续补齐（2026-11-02）

- `runConfig.ts`、`RunConfiguration.tsx` 与 API/执行端已支持最多 8 个预设、增删改/设默认、任务 plan/build 分别选择、思考档位和机器选择。换 Agent 清理旧 slot 配置，删除预设回退默认；同一个 Agent 可以规划用默认 Pi、执行用 Codex 预设。Chief `run_builds` 也可选预设。
- `shellEnv.ts` 在桌面启动时恢复登录 shell 环境并补子进程 PATH；安装目录补齐旧 Claude、fnm 和自定义 Volta，约 20 秒检查 CLI/认证变化，约 5 分钟重探测。
- Codex 自定义 provider 登录校验考虑 `requires_openai_auth`；线程配置只带选中的 provider，避免 `config/read` 中其他内置 provider 的不可重放 auth 默认值导致启动失败。隐藏模型不列入目录。
- 模型服务页有外部 Runtime 标签；订阅用量显示 Claude/Codex 上报的额度窗口、重置时间、账号遮蔽及刷新；无数字的 Runtime 不伪造额度。Token 记录保留真实 runtime，dsh 未上报 Token 时不写虚假的零用量。
- Claude Code/Codex 真实首轮、续接、回退和隔离任务均已通过；dsh/ZCode 已完成协议夹具回归，并从桌面包实际探测到版本和各 57 个模型；真实模型对话仍未验证。补查桌面 CLI 的系统/用户 Applications 路径，同时支持 dsh 自定义网关所引用的 owner .env 凭据。

完整记录见 [RUNTIME-CHECK-2026-11-02.md](RUNTIME-CHECK-2026-11-02.md)。固定交接摘要仍采用第 10.2 节的有界消息记录，工具结果/LLM 概括属于更进一步的增强，没有冒称已实现。
