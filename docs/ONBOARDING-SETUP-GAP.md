# 团队设置引导：原版做法与 TaskHive 差距

核查日期：2026-11-02。范围：首次使用时的团队设置流程（机器、运行时、团队、项目），以及发消息、开任务前的就绪检查。第 1–5 节保留实施前的核查与设计，第 6 节记录已落地内容。Chief 切换 Runtime 另见 [Chief Runtime 分析](TODOS-CHIEF-RUNTIME-ANALYSIS.md)。

证据来自 Todos v0.1.23 前端 bundle 的静态读取，文中 `entry:行号` 指 [entry-1d22ce31….js](/Users/huangshui/Desktop/TaskHive/todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js)。云端 `/models` 的 `recommended` 如何选出没有源码可查。

## 1. 原版做法

### 1.1 没有独立引导页，是一个弹窗

- `/onboarding` 路由（module 1485，entry:183044）只做重定向：`/?setup=1`。
- `SetupProvider`（module 1108，entry:126203）包住整个应用，负责计算完成状态、打开 `SetupModal`（entry:126429）。
- 管理员进入团队时，若设置未完成，自动以 `first_run` 打开弹窗。在 `/team/new`、代登录或 URL 已带 `setup` 时不自动打开。弹窗可以关闭。
- 非管理员打开弹窗只看到提示 `setup.admin_required`："Only a team admin can finish setting the team up…"。

### 1.2 Pi 是内置运行时，默认没有服务商

Pi 随执行端安装，始终存在，但不预置任何模型服务商。外部 CLI（Claude Code、Codex 等）是另外的可选运行时，使用机器上已登录的订阅，不需要配置模型。

### 1.3 完成判断

`deriveOnboardingStatus(machines, agents, projects, models)`（entry:70874）：

| 字段 | 条件 |
| --- | --- |
| `step1Done` | 团队至少有一台机器 |
| `step2Done` | `/api/teams/{id}/models` 至少一个模型（即 Pi 已配服务商），**或** `externalRuntimeSeed(machines)` 非空 |
| `step3Done` | 至少一个 Agent 且至少一个项目 |
| `isComplete` | 三步都完成 |

`externalRuntimeSeed`（entry:70888）按 `EXTERNAL_AGENT_RUNTIMES` 顺序找第一个“有机器能运行、且模型目录非空”的外部 Runtime，返回 `{runtime, modelId}`。模型优先取没有 `upgrade` 标记的，都有标记时取第一个。

### 1.4 四个步骤

`SetupSteps`（entry:131036）按 machine → runtime → team → project 排列，`activeSetupStep`（entry:131529）在前两步未完成时停在对应步骤。

1. **机器**：在桌面端，且本机可以注册到当前团队时（`ce` 为真），弹窗自动调用 `enroll(teamId)` 注册本机，并隐藏机器步骤（`withMachineStep: !ce`，entry:126638）。否则显示添加机器的命令和密钥。
2. **运行时**（entry:130547）：两张卡片。
   - External CLIs：摘要显示已启用 / 可用 / 无可用 / 需处理的 CLI，点击进入 `ExternalRuntimePage` 管理启用、登录和启动失败状态。
   - Built-in runtime（Pi）：`piReady = providers.length > 0`，状态为 Ready 或 Needs a model。点击进入 `PiSetupBody`（entry:130920）：说明文字、“Add provider”按钮（打开 `ProviderAddModal`），以及 “No AI subscription?” 两个外链。
   - 右上角“刷新”按钮重新拉取机器和模型。
3. **团队**：组织图加“创建 Chief”。`CreateAgentForm` 的默认值（entry:126497）优先用 `externalRuntimeSeed` 的 Runtime 和模型，没有就用 `/models` 返回的 `recommended` Pi 模型，名字默认 “Chief”。创建后 `PATCH /api/teams/{id}/chief {agent:{agentId}}` 绑定。进度条上这一步以“已有 Chief”为完成。
4. **项目**：`NewProjectForm`，创建后结束引导。

### 1.5 操作时的就绪检查

弹窗关掉后，以下操作会再次检查并重新弹出，同时用 `setup.reason_*` 说明原因：

| 场景 | 检查 | 出处 |
| --- | --- | --- |
| 给 Chief 发消息 | `ensureReady("chief_send")`：重新拉取机器、模型、成员、项目后按 `isComplete` 判断；不通过时弹窗并抛 `SetupRequiredError`，输入框保留内容 | entry:126313、178327、181803 |
| 启动任务 | `step1Done && step2Done`，否则 `open("build_start")` | entry:177384、208586、136658 |
| Chief 页提示条 | 未完成时显示 `setup.chief_hint` 和“Set up”按钮 | entry:178659 |
| 接口报 `setup_required` | 错误提示的修复按钮打开弹窗（`error_toast`） | entry:115288、113286 |

注意：Chief 发消息要求三步全部完成，启动任务只要求前两步。

### 1.6 本地版不需要的部分

- `/api/teams/{id}/onboarding/setup-event` 遥测上报。
- Pro 套餐、托管模型、云沙箱、结账回跳（`checkout`、`session_id` 参数）。
- 机器 CLI 版本过旧的提示（`PROVIDER_MIN_CLI_VERSION`）：本地执行端随应用发布，版本一致。
- “No AI subscription?” 里的 OpenCode Go 链接带有原版作者的推荐码（`ref=F57MTXATGK`），不应照抄。保留 DeepSeek 链接，OpenCode Go 去掉参数或不放。

## 2. 实施前 TaskHive 现状与差距

| 项目 | 原版 | TaskHive 现在 |
| --- | --- | --- |
| 入口 | `SetupProvider` + `SetupModal`，`/onboarding` 重定向到 `/?setup=1` | [onboarding.tsx](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/app/onboarding.tsx:9) 是独立页面，三张卡片各跳转到一个页面；文件头注释把 module 1485 描述成四步流程，与原版不符 |
| 自动打开 | 管理员首次进入、未完成时自动弹出 | 无 |
| 完成判断 | `deriveOnboardingStatus` | 无，三步都没有完成状态 |
| 机器 | 桌面端自动注册本机并跳过此步 | 需要到“资源 › 机器”手动点注册（[machines/index.tsx](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/app/resources/machines/index.tsx:15)）；引导页提示“本地版尚未接入执行机器”，已过时 |
| 运行时 | External CLIs 与内置 Pi 两张卡片 | 只有“添加服务商”一项；没有外部 CLI 探测 |
| 团队 | 弹窗内创建 Chief，带默认 Runtime / 模型，并自动绑定 | 引导页只提示去团队页手动创建 Agent，再到 Chief 设置里绑定；[CreateAgentModal](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/components/team/CreateAgentModal.tsx:18) 不接受默认值 |
| 项目 | 弹窗内 `NewProjectForm` | 跳转到 [project/new.tsx](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/app/project/new.tsx:27) 整页 |
| 就绪检查 | 发消息、启动任务、提示条、`setup_required` 错误 | 都没有。发消息时由服务端报 `No agent configured for the chief`（[api.ts](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/api.ts:189)）或 `agent_model_missing` / `model_unavailable`（[runs.ts](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/runs.ts:367)）；[apiErrors.ts](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/lib/apiErrors.ts:66) 已映射 `setup_required`，但服务端从不返回它 |
| `/models` | 返回 `{models, recommended}` | 只返回 `{models}`（[api.ts](/Users/huangshui/Desktop/TaskHive/taskhive/src/server/api.ts:387)） |
| 文案 | `onboarding.*`、`setup.*` | 原版文案已在 locales 中；[i18n-local.ts](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/lib/i18n-local.ts:171) 的本地文案说“执行环境尚未接入”，已过时 |

## 3. 设计

### 3.1 结构

- 新增 `src/renderer/lib/setup.ts`：`deriveOnboardingStatus`、`externalRuntimeSeed`、`activeSetupStep`、`previousSetupStep`，规则与原版一致。外部 Runtime 探测未完成前，`externalRuntimeSeed` 固定返回 `null`，所以第 2 步只能靠 Pi 服务商完成。
- 新增 `SetupProvider`（挂在 `_layout.tsx`）和 `SetupModal`，提供 `useSetup()`：`status`、`open(surface)`、`close`、`ensureReady(surface)`、`machines`、`models`、`recommendedModel`、`reload*`。
- `/onboarding` 改为重定向到 `/?setup=1`，`SetupProvider` 读到 `setup` 参数后打开弹窗并清掉参数。

### 3.2 各步骤

1. **机器**：TaskHive 只在桌面端运行，本机总能注册，所以照原版 `ce` 为真的分支处理：管理员打开弹窗且团队没有机器时，自动调用 `enrollLocalMachine(teamId)`，隐藏机器步骤。注册失败时显示错误和重试按钮，不静默跳过。浏览器调试模式下没有桌面桥接，退回现有的手动注册说明。
2. **运行时**：照原版放两张卡片。
   - Pi 卡片：`piReady = providers.length > 0`，点击进入 Pi 设置，内含“添加服务商”。需要把 [providers.tsx](/Users/huangshui/Desktop/TaskHive/taskhive/src/renderer/app/resources/providers.tsx:35) 里的添加弹窗拆成可复用组件。
   - External CLIs 卡片：探测未接入前显示 `onboarding.external_summary_none`（“No available CLIs”），不可点击，也不显示假的可用状态。
3. **团队**：弹窗内创建 Chief。`CreateAgentModal` 增加 `defaults`（名称、runtime、模型）。默认值顺序同原版：`externalRuntimeSeed` → `recommended`。创建成功后 `PATCH /api/teams/{id}/chief {agent:{agentId}}`，失败时提示错误、保留已建的 Agent。
4. **项目**：把 `project/new.tsx` 的表单拆成组件，在弹窗和整页共用。创建后结束引导。

### 3.3 `recommended` 的本地规则

原版由云端决定，没有源码。本地规则（自行设计，需在代码注释中标明）：团队服务商按创建时间排序，取第一个服务商的第一个模型。`GET /api/teams/{id}/models` 返回 `{models, recommended}`，没有模型时 `recommended` 为 `null`。

### 3.4 就绪检查

- 给 Chief 发消息前调用 `ensureReady("chief_send")`，规则照原版：重新拉取后要求三步全部完成，不通过就弹窗并抛 `SetupRequiredError`，输入框保留原文。
- 启动任务前检查 `step1Done && step2Done`，不通过就 `open("build_start")`。
- Chief 页在未完成时显示 `setup.chief_hint` 提示条。
- 服务端兜底：Chief 回合和任务启动在“无机器或无可用模型”时返回 `409 setup_required`，前端错误提示的修复按钮打开弹窗。现有的 `agent_model_missing`、`model_unavailable` 保留给“有模型但 Agent 选的模型不可用”的情况。
- 非管理员只显示 `setup.admin_required`。TaskHive 只有本地用户，实际总是管理员，但判断保留，与原版一致。

### 3.5 文案

使用 locales 里已有的原版 `onboarding.*`、`setup.*` 键。删除或改写 `i18n-local.ts` 中已过时的 `onboarding_local_lede`、`onboarding_machine_note`、`onboarding_*_body`。

## 4. 与 Runtime 切换的关系

- 第 2 步“或者外部 CLI 可用”、团队步骤的外部 Runtime 默认值、External CLIs 卡片，都依赖外部 Runtime 探测和模型目录（[Runtime 分析](TODOS-CHIEF-RUNTIME-ANALYSIS.md) 第 8 节第 2 步）。
- 引导先只按 Pi 跑通；探测接入后，`externalRuntimeSeed` 和卡片状态直接改为读机器上报的数据，不需要改引导结构。
- 引导不能假设团队一定有 Pi 服务商。这一点和 Runtime 交接设计一致：交接摘要不能依赖 Pi 模型。

## 5. 实施顺序与验证

1. `setup.ts` 纯函数和单元测试：各步骤组合下的完成状态、当前步骤、上一步。
2. `/models` 增加 `recommended`，服务端 `setup_required` 兜底及测试。
3. `SetupProvider`、`SetupModal`、自动注册本机、各步骤组件。
4. 发消息、启动任务、提示条、错误提示的接入。
5. 清理旧引导页和过时文案。

验证项：全新数据目录首次启动时自动弹窗；关掉弹窗后发消息被拦截且输入保留；只完成前两步时可启动任务但不能给 Chief 发消息；删除最后一个服务商后再次被拦截；本机注册失败可重试；已有数据的用户升级后不会误弹（已完成时不弹）。

## 6. 实施记录（2026-11-02）

已改为全局 `SetupProvider` / 640px `SetupModal`，旧 `/onboarding` 仅兼容跳转。管理员未完成时自动打开一次，允许关闭；显式设置链接、Chief 提示、发送与任务启动检查均使用同一状态。桌面端根据真实桥接状态判断本机是否可登记，符合条件时自动登记并隐藏机器步骤；失败可重试。已有机器处于离线状态仍算登记完成，离线与容量错误交给执行层处理。

运行时步骤保留 External CLIs 和 Pi 两张卡片。Pi 内直接复用服务商添加表单；团队内创建 Chief 时预填本地推荐模型和本地化名称，创建后自动绑定。绑定失败保留创建结果，重试只重做绑定。项目步骤与独立新建页共用 `NewProjectForm`，支持本地仓库或先建空项目。初次设置数据读取失败可重试，提交中避免误关创建表单。

共享状态规则位于 `packages/core/src/setup.ts`，renderer 的 `lib/setup.ts` 导出相同规则和非 React 调用门槛。`/models` 已增加 `recommended`，采用第 3.3 节公开的本地规则。Chief 首次发送检查完整设置，Build 启动只检查机器和模型；服务端在缺少这两项时返回 `409 setup_required`，不写入消息或 Build。错误提示提供打开设置的操作。

外部 Runtime 探测、启用与模型目录仍未接入，所以 `externalRuntimeSeed` 明确返回 `null`，外部卡片显示无可用 CLI，不能点击；当前仅 Pi 可完成运行时设置。云套餐、遥测和推荐码未加入。本轮没有改写现有机器、Provider 或 Agent 数据来伪造就绪。

验证覆盖见 [VALIDATION.md](VALIDATION.md)。新增纯函数/API 测试及真实 Electron 引导流程使用独立临时数据，不修改日常项目、不调用外部模型。


2026-11-02 后续状态：外部 CLI 探测、模型目录、启用开关与引导默认配置已接通；旧章节中“外部 Runtime 尚未接入”保留为当时记录，最新范围见 `RUNTIME-CHECK-2026-11-02.md`。
