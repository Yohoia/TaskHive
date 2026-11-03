# TaskHive API 兼容契约与本地扩展

本文件依据已提取的 `todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js`，下称 `entry`。行号属于该美化文件。它记录客户端实际读取的数据，不代表恢复了原版服务端实现。首次整理：2026-10-30；对齐当前本地实现：2026-11-02。

阶段 4 核心执行与阶段 5 的定时、能力注入、记忆、附件、仓库浏览、卡片、回退、备份、持久任务队列及 Chief 关注/本地通知均已接入。下文区分原版请求形状与本地实现/偏差；原版调用点不是本地支持承诺。源码入口为 `src/server/api.ts` 及各专题模块；运行证据见 [VALIDATION.md](VALIDATION.md)。

## 1. 启动顺序与最小响应

### Session：必须有 `esUserId`

`GET /api/auth/session`，Metro 模块 945，entry:107687。

```json
{
  "esUserId": "local-user",
  "user": {"email": "local@taskhive.local", "name": "Local User", "image": null},
  "expires": "2099-01-01T00:00:00.000Z",
  "isStaff": false,
  "impersonating": false,
  "createdAt": 1793318400000
}
```

只返回 `user.id` 会被判断为未登录。恢复后的客户端用户结构是 `{id,email,displayName,avatarUrl}`，其中 id 来自 `esUserId`。

`GET /api/auth/csrf` 返回 `{csrfToken:string}`。原版退出调用 `POST /api/auth/signout`，表单字段 `csrfToken`、`json=true`。本地模式无需远程认证。

### 团队、项目、成员与用户资料

`TeamProvider` 模块 965，entry:112543–112715：

| 接口 | 响应形状 | 关键读取 |
|---|---|---|
| `GET /api/teams` | **裸数组** `Team[]` | `find` / `some`，首项作为默认团队 |
| `GET /api/projects?teamId=:id` | **裸数组** `Project[]` | 放入 TeamStore，按 `createdAt` 排序 |
| `GET /api/teams/:id/members` | **裸数组** `Member[]` | actorId、role 决定管理员身份 |
| `GET /api/user/me` | 对象 | `pinnedProjectIds:[]`，账户与通知配置 |
| `GET /api/teams/:id/progress` | `{todos:[],builds:[]}` | 两个字段都会直接迭代 |
| `GET /api/teams/:id/notifications` | `{items:Notification[],unreadThreadIds:string[]}` | 本地持久通知；未读主题转成 Set |
| `GET /api/teams/:id/chief/threads` | `{threads:[]}` | 不能返回裸数组 |

Team 最小业务字段：`id,name,createdAt,plan,avatarStyle`。原版客户端只识别 `free` 或 `pro`，直接收到 `plan:"local"` 时可能在 `PLAN_LIMITS[plan]` 读取处报错；这是原版兼容约束。当前本地 API 实际返回 `plan:'local'`，由自写前端按本地语义显示。`serve-original.mjs` 只转发请求并改 Origin/Host，不转换这个响应，不能据此宣称旧 bundle 已与当前 API 完整兼容。

Member 必要结构：

```json
{
  "id": "member-local",
  "actorId": "local-user",
  "memberType": "user",
  "role": "admin",
  "joinedAt": 1793318400000,
  "v": 1,
  "actor": {
    "id": "local-user",
    "type": "user",
    "displayName": "Local User",
    "email": "local@taskhive.local",
    "avatarUrl": null
  }
}
```

管理员条件：`member.actorId === session.user.id && member.role === 'admin'`。Agent 成员同时应设置 `memberType:'agent'` 和 `actor.type:'agent'`；`getAgentActor` 模块 738（entry:72457）只检查后者。

## 2. 实时事件 SSE

`GET /api/teams/:id/stream`，模块 976、717，entry:113883、70507。

响应 MIME 为 `text/event-stream`，消息通过默认 `message` 事件传 JSON。`TEAM_STREAM_STALE_MS = 10000`，应小于 10 秒发送一次：

```text
data: {"type":"ping","seq":1}

```

常规事件携带单调递增 `seq`，跳号会触发全量 reload；ping 的 seq 是当前最后事件序号，而不是每次心跳加一。

原版客户端识别的事件类型至少包括：`todo`、`todo_delete`、`build`、`member`、`member_delete`、`project`、`project_delete`、`machine`、`machine_delete`、`machine_presence`、`notification`、`chief_brief`、`reconnect`。实体更新用 `{type,doc,v,seq}`。删除字段因实体不同，如 `todoId`、`projectId`、`machineId`。不要用所有请求返回空对象的方式伪装契约完成。

本地当前还发布 `task_queue`、`watch`、`chief_notice`、`notifications_read`、`chief_thread`、`chief_thread_delete`、`schedule`、`schedule_delete`、`document` 等扩展事件，具体字段见各专题；会话流的 `resync/history_restored` 与团队流分开处理。列出原版事件不代表本地已经生成 `chief_brief` 等未实现事件。

## 3. 项目与 Todo

模块 715，entry:70413：

- 原版 `POST /api/projects`：空项目提交 `{provider:'platform',teamId,name}`；GitHub 提交 `{provider:'github',teamId,name,repoFullName,installationId,defaultBranch}`；外部 Git 提交 `{provider:'external',teamId,name,url,defaultBranch,username?,token?,sshKey?,knownHosts?}`。
- 本地创建只接受 `provider:'none'|'platform'`（默认 none），均先建立未关联项目；GitHub/external 返回 501 `git_import_not_implemented`。关联本机仓库使用下方 `/repository` 扩展，不创建远端仓库或推送。
- 创建返回**裸 Project 对象**，前端立即读取 `id`。
- `GET /api/projects/:id` 返回裸 Project；`PATCH` 接受如 `{name}`；`DELETE` 删除。
- Project 使用字段：`id,teamId,name,provider,createdAt,iconUrl,defaultBranch,repoFullName`，其余 Git 字段按功能按需提供。
- `GET /api/projects/:id/todos`、`GET /api/projects/:id/tags` 均返回裸数组（模块 1000，entry:116316）。
- `POST /api/projects/:id/todos` 提交 `{title,spec,tagIds?}`，返回裸 Todo，至少包含 `id,projectId,title,spec,seqNum,phase,createdAt,ownerId,tagIds`。
- `GET /api/todos/:id` 返回裸 Todo；详情读取 `buildHistory:[]`、`latestBuildId`、`assignment`、`hasChecklist`。
- `GET /api/todos/:id/checklist`：本地当前返回空数组；生成核对清单未接入，启动时 `withChecklist:true` 明确拒绝，不能将空数组视为清单能力已完成。
- `POST /api/todos/:id/close` 原版有延迟撤销交互（模块 1067）。
- `POST /api/projects/:id/builds` 返回 `{buildIds:[]}`，见下方“Todo 执行”。

原版 phases（模块 689，entry:66380）：`todo, queued, planning, confirm, plan_reviewing, building, review, implement_reviewing, done, failed, closed`。

### Todo 执行（阶段 4 里程碑 2，按原版契约）

端点与形状来自原版客户端（`entry` 行号）和恢复类型（`packages/types/src/index.ts`，下称 `types`）；服务端实现是本地编写的，不是恢复出来的云端代码。窄类型模块：`packages/types/src/build.ts`（行号逐条标注），Todo/Build 字段见 `packages/types/src/todo.ts`。实现：`src/server/taskRuns.ts`（流程）、`src/server/workspace.ts`（Git）。

| 请求 | 输入与结果 |
| --- | --- |
| `POST /api/projects/:p/builds`（模块 1163，entry:137535） | `{todoIds, assignment?, machineId?, withChecklist?, withPlan?, reusePlan?, confirmReusedPlan?, retryPolicy?}` → `{buildIds}`，不含 `status`。每个 todo 一个 Build，设置 `latestBuildId` 并在 `buildHistory` 前插；先持久入队，派发后才由 `queued` 进入 `planning`（withPlan）或 `building`（直接执行）。`reusePlan` 在工作区准备成功后复制旧计划为新 Build 的 v1，默认停在 `confirm`；只有显式 `confirmReusedPlan:true` 代表提前确认复用计划；上一个 Build 无计划为 409 `plan_not_ready`。仓库未绑定 409 `repository_not_bound`；处于 `UNBUILDABLE_TODO_PHASES`（queued/忙碌/confirm）409 `todo_phase_conflict`；done/failed/review/todo/closed 为重新运行，旧 Build 只读保留 |
| `POST /api/builds/:b/steps`（模块 1164） | 可立即启动时返回 `{ok:true, runId}`；容量不足时返回 `{ok:true,runId:queueId,queued:true}`，不含 `status`（模块 718 entry:70565 遇到 `status` 会轮询）。`{action:'confirm'}`（entry:208824）：仅 `confirm`，无计划 409 `plan_not_ready`，进入 `building`，会话写入系统消息 `{kind:'plan_confirmed'}`。`{action:'revision', side, feedback, clientMessageId?, origin?}`（entry:210244）：`side` 必须等于 `revisionSideForPhase(phase)`，否则 409 `todo_phase_conflict`；用户消息 id 为 `${buildId}:${clientMessageId}`，重复为 409 `duplicate_message`。`{action:'retry'}`（entry:210311）：仅 `failed` 且最后一轮失败，否则 409 `nothing_to_retry`/`todo_phase_conflict`；同一 Build、分支重跑该轮（merge 使用独立临时会话），系统消息 `{kind:'turn_retried'}`。`{action:'review',agentId,note?,thinkingLevel?,machineId?}`：在 confirm/review 发起独立审核，返回 `{ok:true,runId}`；详见下方独立审核契约 |
| `DELETE /api/builds/:b/steps[?runId=&discard=1]`（entry:137894） | 立即返回 `{ok:true}`；没有进行中的轮次且没有待派发队列记录时为 409 `no_active_run`，`runId` 不是当前轮次 409 `run_view_outdated`。被停止的轮次标 `cancelled`，消息 `stopReason:'cancelled'`、`cancelledBy{id,name,discarded?}`，todo 停在该轨道的关口（`restPhaseOf`：计划轨 `confirm`，执行轨 `review`）。普通生产轮不丢弃：已写文件作为一次 checkpoint 提交并生成变更版本；`discard=1`：工作树 `reset --hard` 回到本轮开始时的 checkpoint 并 `clean -fd`，不生成新版本。合并轮只保留或移除私有现场，原产物不变；审核轮忽略 discard |
| `POST /api/builds/:b/merge`（entry:137903） | 仅 `review`、有 `diffHash`、`merged !== true`，无冲突返回 `{ok:true, merged:true}`；有冲突返回 `{ok:true, merged:false, runId}` 并进入 building，见下方“合并（本地落地）” |
| `POST /api/todos/:id/{complete,reset,uncomplete,reopen,close}`（模块 1451 entry:177371–177536，模块 1612 entry:208855） | 返回裸 Todo。`complete`：拒绝 `isCompleteRejectedPhase`、queued 和进行中的轮次；记录 `prevPhase`，有未合并 diff 时系统消息 `todo_completed{unmerged:true, branch}`。`close`：拒绝 `isCloseRejectedPhase`。`uncomplete`（仅 done）/`reopen`（仅 closed）回到 `uncompleteTargetOf`（`prevPhase`，否则有 Build 为 review、无 Build 为 todo）。`reset`：仅 `isResettablePhase`，先停止进行中的轮次，删除该 todo 的全部 Build/消息/文档，回到 `todo` 且 `latestBuildId:null` |
| `GET /api/builds/:id` | 裸 Build（types:1962–2039）：`id, todoId, withPlan, withChecklist, prevPhase, triggerSource:'user'\|'chief'\|'schedule', pinnedMachineId, planDocId, changesDocId, errorMessage, createdAt, prUrl:null, merged, diffHash, checkpointError, pendingRestore:null\|RestoreCheckpoint, historyEpoch, v`；无 `status`。本地附加字段：`worktreePath, branch, baseSha, headSha, repositoryPath, defaultBranch, mergedSha?, runs[]`（BuildRun types:4010：`id, phase, status, agent, createdAt, completedAt, durationMs, usage, errorMessage, stopReason, commitSha, cancelledBy`，另有本地 `startSha`、`prompt`）；Build 另带重试策略快照 `retryPolicy` 及响应时计算的 `queue`，见下一节 |
| `GET /api/documents/:id` | `{id, kind:'plan'\|'changes', content, version, buildId, createdAt, agentId, runId}`；changes 另有 `content:'', headSha, baseSha, diffHash, changesSummary{files[{path,additions,deletions}],additions,deletions}`（types:2049–2097）。本地附加 `todoId, teamId`。缺失 404 |
| `GET /api/documents/:id/versions`（entry:113636） | `{versions}`：同一 Build 同 kind 的文档，按 `version` 倒序；阶段 5 起每个版本可带 `restoreMessageId`（见「检查点回退」） |
| `GET /api/documents/:id/diff[?against=:docId]`（模块 1423 entry:171713） | DiffResponse（types:2735–2765）`{isGit, files[{path, additions, deletions, patch, canExpand?, omitted?}], mergeBaseSha, headSha, unavailableReason?}`。changes：真实 `git diff -M -U3 baseSha headSha`（或 `against` 文档的 headSha），`patch` 为单文件 `diff --git` 段，可直接给 `packages/core/src/diff.ts parseDiff`；单文件超 500 KB 只留头部并标 `omitted:'too_large'`，总量超 2 MB 后标 `omitted:'budget', canExpand:true`；git 无法回答时 `unavailableReason:'unavailable'`。plan：必须带 `against`（同 Build 的另一版计划，entry:209362），用 `git diff --no-index` 比较 Markdown，`isGit:false`，路径 `plan.md` |
| `GET /api/documents/:id/diff/file?path=[&against=]`（entry:171734） | 单个全上下文 DiffFile（无 `canExpand`）；文件不在 diff 中 404 |

### 持久队列、共享并发与有限安全重试（本地扩展）

| 接口 | 契约 |
| --- | --- |
| `GET /api/local/task-queue/settings` | `{maxConcurrentTasks:4,maxRetries:0,paused:false}` 为初始默认值；本机数据目录共享，跨团队总量控制 |
| `PATCH /api/local/task-queue/settings` | 仅上述字段，分别为整数 1–100、整数 0–3、布尔；非法返回 400 `invalid_queue_settings`。重试上限只影响新 Build；暂停只阻止任务队列派发，当前轮次完成，普通 Chief 对话及只读自动汇报不受暂停开关控制 |
| `GET /api/teams/:id/queue` | `{items:[{buildId,id,kind,status,position,availableAt,reason,attempt}],settings}`，仅返回该团队；不暴露内部操作载荷 |

初次启动原子保存 Build/Todo 与队列记录后返回 `{buildIds}`，不保证已经开始模型轮次。`retryPolicy:{maxRetries:0..3}` 可覆盖新 Build 的全局默认，非法为 400 `invalid_retry_policy`。`reusePlan:true` 默认仍等确认；界面「复用并执行」显式传 `confirmReusedPlan:true`，记录的是已获用户确认的操作。

等待期间 Todo.phase 为 `queued`。满载时确认/修改/审核/重试等模型步骤返回 `{ok:true,runId:queueId,queued:true}`；派发后真实 runId 通过 Build/会话事件取得。队列绑定期望轮数、historyEpoch 与计划/变更文档，过期不执行。已确认的计划只在容量可用时执行，其他计划不会自动批准。任务最多保留 1000 个等待/已领取记录，超限 409 `queue_limit`。

Build GET 与团队 build 事件附加 `queue:null|{id,kind:'prepare'|'step'|'retry',status:'waiting'|'claimed',position,availableAt,reason,attempt}`，position 为该团队等待序位（claimed 为 0）；team `task_queue` 事件为 `{id,buildId,status}`，提示重读。先入先出选择可运行任务，离线/关闭接单的等待记录显示原因；等待退避中的任务不阻塞其他可运行任务。

`DELETE /api/builds/:b/steps` 也支持取消队列，无 runId 或指定 queueId；初次准备取消回到 todo，保留取消历史，后续步骤恢复原关口，自动重试取消回到 failed。取消不删除已存在的工作树。等待任务退出/重启保存；已领取但未发出模型轮次可重新准备，已执行中断轮次仍失败，不能自动重放。

并发取全局与登记机器上限较小值，未登记也受全局约束。Chief 即时对话、真实执行轮次、已领取准备与合并保留位共享计数；等待不占位。定时到期预检仍按容量报告 skipped_quota，不改变定时规则原有语义。单个本地服务调度，不提供分布式抢占。

自动重试仅适用于生产计划/执行（含修订）的瞬时模型失败：429/500/502/503/504 或连接超时等，并且无任何输出、工具调用、已送达插话、问答或文件/提交变化。认证、配额/账单、Git、工作区、执行器中断不重试；审核、合并、Chief 不使用此策略。生产轮次关闭 SDK 内部自动重试，避免倍增。按每个逻辑轮次最多额外 0–3 次，等待 2/4/8 秒；每次新轮次保留失败历史及 attempt/retryRootId。派发前再次核对工作树干净且 HEAD 等于记录的 checkpoint，否则失败 `retry_workspace_changed`，不覆盖文件。重试不自动合并或批准计划。

### 独立审核（review sink）

`POST /api/builds/:b/steps` 的 `review` 只在 confirm/review 且分别有 planDocId/changesDocId 时接受。agentId 必须是本团队 Agent；note 最多 800 字符；thinkingLevel 使用既有档位；machineId 可选本团队已登记的本机，离线或关闭接单时明确拒绝；单纯容量不足由统一步骤入口保存待审核请求，返回 `queued:true`，派发前再次核对文档与机器。请求可带当前 planDocId 或 changesDocId，过期 409。再次启动或修改/删除/重绑运行中的任务与项目会被忙碌状态拒绝。

创建 `review_requested{name,actorId,reviewerId,reviewer,note?,byAgent?}` 系统消息，轮次为 plan_review/implement_review，阶段为 plan_reviewing/implement_reviewing，消息与 activeRun 带审核者 Agent 元数据。服务端准备独立 detached checkout 和私有上下文文件，执行器只允许 read/grep/find/ls，persistent:false，不接生产会话，也没有可写远程工具。审核固定于发起时的 Document 和 SHA，读取范围是任务、固定产物和对话。变化 Diff 使用现有预算与省略标记。

成功：审核助手消息保留在对话中，原 Agent 自动收到 `origin:'synthetic'` 的意见并运行 plan_revision/implement_revision；结束后仍等用户确认/完成，不自动合并或再次审核。失败（含空意见、长度截断、模型错误、准备失败）/取消：原产物不变，停回其人工关口。`retry` 在关口且最后轮次为失败审核时，重新请求原审核者和附言；生产轮次的原 retry 行为保留。审核停止忽略 discard，不重置生产工作树。重启清理审核资源并保留错误，reset 后的迟到结果不会重建任务历史。

本地扩展：审核 run 保存 reviewDocId/reviewHeadSha/reviewRequest/reviewWorkspacePath/reviewContextPath，以便版本绑定、重试和清理。审核 checkout 位于数据目录 worktrees/review-run-…，上下文文件位于 pi/review-run-….md（0600）；正常结束、取消和服务关闭均等待准备/清理，异常启动也尝试清理。当前不开放审核者执行终端验证；机器选择使用同一登记与运行检查。

阶段（STEP_DEF，types:1353）：`plan`/`plan_revision` 在 `planning` 运行、结束于 `confirm`；`implement`/`implement_revision` 在 `building` 运行、结束于 `review`；出错为 `failed`。Build 不是状态机（types:1962），轮次状态在 `build.runs`。每次 Build 写入都按 URL 中的 buildId 校验：todo 已指向新 Build 时为 409 `A newer build has started for this task`（`SUPERSEDED_BUILD_ERROR`，types:1442）。本地附加的身份校验：`confirm`/`revision(plan)` 可带 `planDocId`，`revision(implement)`/`merge` 可带 `changesDocId`，与当前不符时为 409 `run_view_outdated`，避免旧窗口批准未看过的结果；不带则只校验 buildId（与原版请求体一致）。

会话：conversationId = buildId（模块 1614 entry:210035）。`/api/conversations/:id/messages|stream` 与 Chief 同形状；消息 `phase` 为 StepKind。首轮用户消息 id 为 `${buildId}:task`；确认、重试的轮次没有用户气泡，以 `role:'system'`、JSON 内容的系统消息作锚点（types:3514），并在 `step_start.systemMessage` 中下发。计划轮按原版 `<plan>…</plan>` 解析（`parsePlanOutput`，types:3902）：块内为计划文档新版本，块外为回复，消息内容为 `planMessageContent(reply, planDocId)`，即以 `[plan](doc:<id>)` 结尾；没有计划块的回复不产生新版本。本地兜底：首轮计划没有计划块时整段回复作为 v1。`/messages` 的 `chips.docs` 按消息中的 doc 标记解析。工具调用只通过流中的 `tool_start{toolName,detail,startedAt}` 显示；原版消息不持久化工具块（`toLocalMsg` 设 `blocks:[]`），本地也不保存，不再下发 `tool_end`。

团队流：每次 Build 写入 `v+1` 并发布 `build{doc,v,seq}`，todo 同理发布 `todo`；`seq` 连续递增。`buildHistory`（types:1891 `{id, createdAt, withPlan, planDocId, prUrl, errorMessage, usage?, durationMs?, outcome?}`）、`hasPlan/hasChanges/hasChecklist`、`phaseAt/lastRunAt` 在每次 todo 写入时由 Build 重算并持久化，所以任何 `todo` 事件都带完整历史。`/api/teams/:t/progress` 的 `builds` 为真实 Build。

工作区与 checkpoint：每个 Build 从项目默认分支（绑定时检出的分支）当前提交建立 `taskhive/build-…` 分支和数据目录 `worktrees/build-…`（原版为 `tds/conv-<id>`，types:4283，本地保留自有前缀以免与原版分支混淆）。用户目录的未提交内容不带入、不重置。计划轮只有 read/grep/find/ls。执行轨每轮结束时在 Build 自己的工作树执行 `git add -A` 并提交（原版 commitCheckpoint，executor workspace.ts:274；提交身份 TaskHive，关闭 hooks），提交信息取回复中合规的 `<commit_message>`（types:3862），否则 `chore: checkpoint <runId>`。提交后计算 `diffHash`（`git diff --raw` 的 sha256），与上一版不同才新建 changes 文档。因此未跟踪的新文件也在变更里。未取用的原版细节：嵌套无提交仓库的跳过、ignored 文件的索引清理。

合并（本地落地）：原版文档 `/docs/git/merging` 与 types:1336、3815–3830 表明：干净合并可完成，Agent 解决冲突后回到 review。实现保留无冲突的直接落地路径；有冲突时开启独立 `merge` 轮次，运行原执行 Agent、私有 detached checkout 和临时 pi 会话，默认分支始终由用户再次确认后才落地。

- 预检只使用被审阅的 changes 文档 `headSha`：默认分支是其祖先则快进；否则 `git merge-tree --write-tree` 计算合并（需要 Git ≥ 2.38）；无冲突用 `commit-tree` 生成合并提交。默认分支工作树有已跟踪未提交改动返回 409 `merge_worktree_dirty`；HEAD 移动返回 `merge_base_moved`；未跟踪文件由 Git 的 ff-only 覆盖检查保护。默认分支未检出时使用带预期旧值的 update-ref，目标不存在返回 `merge_target_missing`。已包含原产物的目标允许幂等确认。
- 真冲突固定 `mergeStartSha`、`mergeTargetSha`、`mergeDocId` 和 `mergeWorkspacePath`，写入 `merge_started` 系统消息、phase:merge 的轮次及流式消息。私有工作树从文档的 SHA 合入固定的目标 SHA；执行 Agent 可用现有 read/edit/write/bash 等编码工具，需逐一 git add/git rm 标记解决。prompt 禁止修改其他工作树、切换分支、reset、abort、commit、push；服务端提交并检查结果。worktree 是文件隔离，非 shell 权限隔离。
- Git 校验剩余冲突标记（与固定目标 SHA 比较，覆盖模型自行提交的情况）、未合并索引、HEAD/MERGE_HEAD 与双方提交祖先关系；模型的 `<merge_status>clean</merge_status>` 无法绕过校验。残留冲突报 `merge_unresolved`；锚点变化报 `merge_attempt_changed`。元数据用恢复的 parseMergeOutput 去除，未信任其状态声明。
- 成功只快进任务分支，生成新版 changes 文档（baseSha 为固定的目标，headSha 为解决后的提交），设置 mergeStatus:resolved、merged:false，回到 review。此时不移动默认分支；界面提示检查新 Diff 后再次确认。默认分支在处理中继续前进，也不会被覆盖；下次确认重新预检最新目标，必要时再次解决冲突。最终成功设置 merged:true、mergedSha、Todo done（prevPhase:review），并写入 todo_completed 系统消息。
- 失败标记 failed，retry 复用锚点仍匹配的私有现场。取消停回 review，保留原文档/任务分支，默认保留私有现场；discard=1 只移除本次私有工作树。之后再次合并可继续有效现场，锚点不匹配时保留旧文件、创建新现场。成功后移除临时工作树。清理失败不会把已提交的结果反转为失败。
- SQLite 先保存 pendingLanding 预检预约、pendingMerge 候选提交再快进任务分支。重启恢复预约到 review；对持久候选幂等完成任务分支与新文档的登记，仍需用户确认，不自动完成。中断轮次保留 executor_interrupted 失败记录，绝不按普通生产轮次对旧任务分支 checkpoint；取消时的丢弃意图也在发出停止前持久化。


中断与关闭：退出时父进程等待执行器结束再关闭 SQLite；执行器收到 SIGTERM/SIGINT/SIGHUP 或 IPC 断开时中止会话并等待 pi 清理工具（包括 detached bash 进程组），8 秒上限。重启时运行中的轮次标 `failed`、`errorMessage:'executor_interrupted'`，todo 进入 `failed`；`recoverWorkspaceDiffs` 为被中断的执行轮补做 checkpoint 和 changes 文档，之后可 retry 或重新运行；不会自动续跑或标成成功。

本地未提供：核对清单 `withChecklist:true`（501 `checklist_not_connected`）、PR 与托管推送。Build 回退、`pendingRestore` 与 steer 已实现，见下文对应契约。删除或 reset 不删除 worktree/分支，清理入口尚未提供。worktree 是 Git 文件隔离，执行器以当前本机用户权限运行。

本地适配（非原版）：

| 请求 | 输入与结果 |
| --- | --- |
| `POST /api/projects/:id/repository` | `{localPath}`，必须为已有提交的本机 Git 根目录绝对路径；返回带 `localPath, provider:'local', defaultBranch`（当前检出分支）的 Project。原版没有本机路径项目。有 queued/planning/building 任务时 409 `run_active`；异步 Git 检查后在同一事务内复查。错误：非绝对路径 400 `invalid_repository_path`，不存在 400 `repository_not_found`，非顶层 400 `repository_root_required`，不是 Git 仓库 409 `not_a_git_repository`，没有提交 409 `repository_no_commits`。只读，不写 remote、提交或工作区。新建项目的「导入本地文件夹」先按原版 `POST /api/projects {provider:'platform',teamId,name}` 建项目，再调用本接口 |
| `PATCH /api/projects/:id {defaultBranch}` | 已关联仓库时必须是该仓库 `refs/heads` 下的分支，否则 400 `invalid_branch` |

已移除的旧本地端点：`/api/todos/:id/{start,confirm,changes,revise-plan,stop}`、`GET /api/todos/:id/builds`、`GET /api/builds/:id/{diff,events}`。原版没有对应接口：Diff 从 changes 文档读取，工具日志在会话流中。


### 仓库浏览（阶段 5，`src/server/repository.ts`）

原版消费点：项目文件页 ProjectFilesView（entry 模块 1487）、FileSource（1417）、usePreviewToken（1369）、downloadRepoFile（1418）、设置页分支行（1514）。形状见 `packages/types/src/repository.ts`（证据 index.ts:1235–1254、1636–1666）。全部为 GET，只读已关联仓库的已提交对象（不读工作区）；未关联项目 409 `repo_not_linked`；项目不存在 404。`ref` 为该仓库的分支名或 40 位 SHA，空则用项目 defaultBranch；其他（含 `-` 开头、`~^:` 等）404 `not_found`。路径中有 `..` 段或控制字符 400 `invalid_path`；符号链接经 `git cat-file --follow-symlinks` 在提交树内解析，指向树外 403 `symlink_outside_repository`。

| 请求 | 结果 |
| --- | --- |
| `GET /api/projects/:id/branches[?resolve=]` | `{branches, defaultBranch, branchTodos, branchTimes, staleRef?}`。本地构建分支 `taskhive/<buildId>` 经 builds 映射到 todo；`resolve` 指向已不存在的构建分支且同一 todo 有现存最新构建分支时给 `staleRef` |
| `GET /api/projects/:id/tree?ref=` | `{sha, truncated, entries:[{path,type:'blob'\|'commit',mode,size\|null}]}`，`ls-tree -r -l`，超过 20000 条截断 |
| `GET /api/projects/:id/commits?ref=` | `{resolvedSha, commits:[{sha,shortSha,authorName,authorEmail,authoredAt(秒),subject}], nextCursor}`，每页 30，`nextCursor` 为下一页的 `?ref=` |
| `GET /api/projects/:id/file?path=[&ref=]` | `text/plain` 正文；目录/不存在 404 `not_found`，超过 1,000,000 字节 413 `too_large`，前 8000 字节含 NUL 422 `binary` |
| `GET /api/projects/:id/preview-token[?ref=]` | `{token, expiresAt}`：192 位随机 token，绑定项目+仓库+解析后的提交，15 分钟，进程内存 |
| `GET /api/projects/:id/raw/:token/<path>` | 文件原字节，按扩展名给类型（未知为 octet-stream），上限 200 MB；HTML/SVG 等带 `sandbox allow-scripts; connect-src 'none'` CSP，PDF 不加 sandbox 但不授脚本。token 未知、过期、属于其他项目或项目已换绑：404 `preview_token_invalid` |
| `GET /api/projects/:id/download?ref=&path=` | 附件下载（`Content-Disposition`）；`bundle=1` 501 `html_bundle_not_available` |

Next 的 catch-all 文件名决定被它从 query 中剔除的键：`pages/api/[...taskhiveRoute].ts`，不能叫 `[...path]`（会吞掉 `?path=`）。

## 4. Chief、会话

`GET /api/teams/:id/chief[?thread=:threadId]` 至少返回：

```json
{
  "chief": {"id":"team-local","teamId":"team-local","charter":"","agent":null,"machineId":null,"compactionModel":null},
  "agentActor": null,
  "watches": [],
  "wakes": []
}
```

证据：模块 1392，entry:164472 直接迭代 watches/wakes、164519 直接读取 chief.id。`PATCH` 修改 chief 配置；绑定 agent 时提交 `agent:{agentId,thinkingLevel?}`。不存在 agent 可以真实为空，不应伪造模型或在线执行状态。

`charter` 为字符串，最多 20,000 字符，可清空；无效值返回 `400 invalid_charter`。设置页与 `update_team` 输入卡保存的章程，在下一次新 Chief 轮次中作为 `## Team charter` 加入系统提示；既有主题续接也读取最新配置。运行中的轮次保持启动时的配置快照，自动汇报仍受只读工具白名单限制。

`compactionModel` 为 `null` 或 `{provider,modelId}`。`null` 使用对话主模型；对象必须引用当前团队模型目录中的模型，格式错误返回 `400 invalid_compaction_model`，不可用/跨团队引用返回 `409 model_unavailable`，拒绝时整次 PATCH 不写入。配置在下一次新 Chief 轮次交给执行器，长对话达到 pi 自动压缩阈值时生效；不会立即压缩，也不更换回复主模型。执行器通过 `session_before_compact` 调用 pi 的原有 `compact()`，保留分段、摘要检查点、重试与停止信号。模型后来被删除、凭据不可用或摘要失败时记录警告并回退主模型；用户取消不会启动回退或保存半截摘要。成功摘要的用量单独归入实际执行摘要的 provider/model，普通回复用量继续归主模型。

Chief threads（模块 1070，entry:120695）：

- `GET /chief/threads[?context=1]` → `{threads:[]}`。
- `POST /chief/threads` → `{thread:Thread}`。
- `PATCH /chief/threads/:id` 提交 `{title}`、`{briefSeenAt}`、`{waitingDoneAt}`，返回 `{thread:Thread}`。
- `DELETE /chief/threads/:id[?moveWatchesTo=]`。
- `GET /chief/threads/:id/watches` → `{todos:WatchView[]}`；`WatchView` 含 todoId/seqNum/title/phase/threadId/threadTitle/createdAt/reason/wakeOn。
- Thread 字段：`id,teamId,title,createdAt,updatedAt,lastTurnAt,lastUserAt,activeRun,lastTurnFailed,historyEpoch`。新空会话 `title:null,lastTurnAt:null,activeRun:false`。

### 任务关注与本地通知（2026-11-02）

原版依据：types/index.ts:2297–2340（TodoWatch/WatchWakeEvent/todoWatchId）、3084–3102（Notification），llms-full.txt「Event-filtered watches」。窄契约在 `packages/types/src/watch.ts`；调度与持久化为本地 `src/server/followups.ts`，不是恢复的云端服务。

| 请求/工具 | 本地契约 |
| --- | --- |
| `POST /api/teams/:t/chief/threads/:id/watches` | `{todoId,reason?,wakeOn?:('gate'\|'done'\|'merged'\|'closed')[]\|null}`；同用户/任务只有一行，显式关注可移动至同团队的另一个主题。自动关注默认 `['gate','done']`，已有关注保留；显式省略/null 为全部事件，空数组只保存静默消息，失败/审核失败/任务问答始终触发汇报 |
| `DELETE /api/teams/:t/chief/threads/:id/watches` | `{todoId}`，幂等；只撤销当前主题的关注，并使尚未发送的自动汇报失效 |
| `GET /api/teams/:t/chief` | `watches` 返回本团队真实关注视图；`wakes:[]` 仍表示未提供定时唤醒 |
| `watches` / `watch_todos` / `unwatch_todos` | Chief 工具，分别读本主题关注、`{todoIds,reason?,wakeOn?}`、`{todoIds}`；只处理本团队任务，不启动任务 |
| `GET /api/teams/:t/notifications` | `{items,unreadThreadIds}`；items 为当前用户最近 100 条，按 createdAt 降序；未读集合包含所有未读 chief_message 的主题，不限于最近 100 条 |
| `PATCH /api/teams/:t/notifications` | `{threadId}`、`{ids:string[≤100]}` 或 `{all:true}` 标为已读，返回更新后的视图；跨团队主题 404，非法选择 400 |

通知沿用 `id,teamId,userId,type,entityId,entityRef,agent,snippet,readAt,createdAt,channels` 形状，`channels:['local']` 只表示本地记录，不冒充已投递邮件/远程推送。涵盖计划关口、执行审阅、失败、结束、定时派发失败和 Chief 回复。snippet 复用原版 `markdownExcerpt`，不把 chip 的内部链接格式放进通知正文。

服务每 500ms 合并读取任务当前状态；游标/关注/通知/待汇报记录保存在 SQLite。新任务发布时建立基线，避免快速失败漏报；已有任务不会因首次升级就批量补发旧通知。只在派发时仍匹配当前 Build/关口/轮次的更新启动汇报。忙碌、容量不足、离线或未配置 Chief 时，主题内消息与通知先持久保存，自动汇报等待；取消关注、换主题或任务状态已更新则淘汰旧待汇报。无定时规则的终态会消费关注，审核失败仍在关口，不消费；定时任务继续保留。

自动汇报走 Chief/pi 的真实轮次，`automatic:true` / `origin:'synthetic'` 的内部提示不展示，也不是回退锚点。工具只提供 projects/todos/agents/conversation/watches/schedules；服务端再次校验只读白名单，不注入 MCP、密钥、附件工具、确认/输入卡或记忆写工具。`ExecutorStep.reportOnly` 阻止通用 dispatch 补入附件权限。自动汇报不会执行、批准、修订、完成或合并任务。它可能消耗用户配置模型的额度。

发送前原子记录 claimed；进程中断后不重放不确定的轮次，已保存的主题消息仍可查看。每条更新至多发起一个自动轮次；模型失败不无限补发。主题或任务删除会清理其关注/待汇报与对应通知。团队事件新增 `watch`、`chief_notice`、`notification`、`notifications_read`，会话新增 `resync` 提示重读快照。

前端沿用侧栏未读样式，打开可见主题标已读，后续新消息只在窗口聚焦时自动清除未读；设置页支持单条跳转及全部已读。应用打开时在前台提供页内提醒，在后台按 notificationPrefs.push 调用现有系统通知桥接。系统权限/投递受 OS 控制；关闭应用期间不运行此调度，没有邮件、远程推送、每日/每周摘要、`set_wake` 或自动执行的委托机制。

`GET /api/conversations/:id/messages[?before=:createdAt,:id]`（模块 968，entry:113457）：

```json
{
  "messages": [],
  "chips": {"todos":{},"projects":{},"skills":{},"machines":{},"docs":{}},
  "historyEpoch": 0,
  "steerPending": [],
  "activeRun": null,
  "nextCursor": null
}
```

chips 是按 id 索引的**对象**，不是数组。`messages[]` 为原版 Message 形状（types/index.ts ~3943）：`id,role,content,phase,agent{agentId,provider,modelId,thinkingLevel?},createdAt,durationMs?,isError?,stopReason?('length'|'error'|'cancelled'),stopError?`；用户消息 id 为 `${threadId}:${clientMessageId}`。`activeRun` 为 `{id,text,phase,tool?,createdAt}`（模块 726）。

Chief 发送（阶段 4 里程碑 1，已实现）：

- `POST /api/teams/:t/chief/threads/:id/steps` 提交 `{content, clientMessageId?, tz?}`（模块 1140），**立即**返回 `{ok:true, runId}`（不得含 `status` 键，否则客户端会轮询）；`runId` 即助手消息 id。未配置 Chief Agent 返回 409 `No agent configured for the chief`（原版字符串，映射 `chief.no_agent`）；Agent 无模型 409 `agent_model_missing`；服务商缺失 409 `model_unavailable`；已有进行中的一轮 409 `run_active`。
- `DELETE` 同路径停止当前一轮，返回 `{ok}`；已产出的文本保留，消息 `stopReason:'cancelled'`。
- `GET /api/conversations/:id/stream`：SSE 默认 message 事件，每 4s `{"type":"ping"}`。事件序列 `step_start{assistantMessageId,messagePhase,userMessageId,userText,userCreatedAt,assistantCreatedAt,agent}` → `delta{text}` / `thinking{text}` / `tool_start{toolName,detail,startedAt}` / `stage{stage,state}` / `retry{attempt,maxAttempts}` / `compact{active}` → `state{messageId,durationMs,stopReason?}` 或 `failed{messageId,error,durationMs}`（模块 1458）。
- 有进行中的一轮时删除会话返回 409 `run_active`。线程变更经团队流 `chief_thread{doc}` 推送。
- 执行：本地服务端 fork `out/executor/index.js`（pi 运行时），见 VALIDATION.md。questionAnswer、steer 与附件已接入，见问答卡、执行中插话和附件契约。

Chief 团队工具（阶段 4，2026-10-31）：

- 机制按原版 remote tools：步骤携带 `remoteTools: RemoteToolDef[]`（types:4265，只有元数据：`name,label,description,parameters`(JSON Schema),`replaySafe?`），执行器像 machine 的 makeRemoteTools（machine-dist.js:2972）把它们注册为 pi `customTools` 并加入工具白名单；每次调用经 fork IPC `tool_call{stepId,callId,name,params}` → `tool_result{callId,ok,text}` 回到服务端（原版为 `POST /api/machine/tool/[stepId] {name,params}` → `{text}`/`{error}`），成功与拒绝都作为工具文本交给模型。中止时执行器拒绝等待中的调用；服务端只在该步骤仍在运行时、用该步骤自己的处理器执行（步骤 id 决定团队，参数中的团队一律不信任）。实现：`src/server/chiefTools.ts`（工具定义、提示、分发）、`src/server/todos.ts`（与 UI 路由共用的建/改 todo），构建与生命周期复用 `taskRuns.ts` 的 `startBuilds/postBuildStep/cancelBuildStep/todoAction`，因而发布相同的 `todo`/`build` 团队事件。
- 原版服务端代码不可得。工具名与参数取自原版 MCP 工具表（与 Chief 能力对应，llms-full.txt「Complete MCP tool reference」）和 types 注释；描述、结果文字为重建。

| 工具 | 来源 | 本地行为 |
| --- | --- | --- |
| `projects` | 原名（MCP） | 本团队项目：projectId、`[名称](project:id)`、绑定的本机仓库、默认分支、未完成数 |
| `todos` | 原名（MCP） | 无 `id`：按项目分组列表，`projectId/phase[]/query/limit(≤500,默认50)/sort`，默认排除 done/closed；有 `id`：完整读取（阶段、负责人、Agent、最新 Build、全文 spec） |
| `agents` | 原名（MCP；包含 `runPresets`） | Agent id、名称、模型、思考档位、描述；本团队登记的机器 ID、在线/接单状态与运行数量 |
| `conversation` | 原名（MCP） | 最新 Build：轮次与状态（含 `stopped by …`，cancellerNote types:3981）、计划 `[plan](doc:id)`、变更摘要、对话记录（每条≤2000 字、总量≤12000 字，保留最新）、进行中轮次（阶段、耗时、当前工具、最新文本）。原版的增量读取游标未实现 |
| `create_todo` | 原名 | `{projectId,title,spec?}`，建 backlog todo（不启动）；`createdBy`=Chief 的 Agent、`ownerId`=本地用户、`sourceBuildId`=Chief id；10 分钟内相同建立返回原 todo；每 24 小时 100 个（ACCOUNT_TODO_DAILY_CAP）、项目未完成 400 个（MAX_OPEN_TODOS_PER_PROJECT）。自动关注到发起创建的主题 |
| `update_todo` | 原名 | `{id,title?,spec?,tagIds?}`，规则同 PATCH `/api/todos/:id` |
| `run_builds` | 原名 | `{items[≤20]{todoId,…选项}, …选项作批量默认, fromScratch?}`；`agentId` 可为 id 或唯一名称（去掉 `@`/`agent:`）；未指定时用 todo 自己的分配，否则继承项目中最近分配的 Agent，都没有时返回 `NOTHING STARTED` 与 Agent 名单。分组按 groupDispatchItems（types:2436），`withPlan` 缺省为 false（与 `!!item.withPlan` 一致）；failed 且满足 continuesInPlace（types:2452）时原地 retry。Build `triggerSource:'chief'`，首条消息 `triggerBy:'chief'`。`machineId` 传递给同一运行入口并按机器分组；`withChecklist`、`presetId` 如实拒绝，不启动 |
| `confirm_builds` | 原名 | `{todoIds}`，仅 owner；走 `POST /api/builds/:b/steps {action:'confirm'}`，系统消息 `plan_confirmed{name,actorId,agent,agentId}` 且 `triggerBy:'chief'` |
| `cancel_builds` | 原名 | `{todoIds, discard?}`（`discard` 依据 Canceller.discarded 注释重建），`cancelledBy{id,name,agent:true}`；支持取消持久队列；初次准备回到 todo，等待的后续轮次回到原关口 |
| `run_review` | 原名 | todoId、审核 agentId（ID/唯一精确名称）、可选 note/thinkingLevel；原入口启动独立审核和一次自动修订，按团队隔离，同一 Chief 轮次每 Todo 最多一次。不确认/合并/完成，也不假装已完成审核 |
| `message_todo` | 原名 | confirm/review/failed 时以 `origin:'chief'` 发起计划/执行修订；运行中插话与 `interrupt` 拒绝 |
| `complete_todos` / `close_todos` / `reopen_todos` | 原名 | 走 `/api/todos/:id/{complete,close,uncomplete\|reopen}`，提示消息带 `agent/agentId` |
| `schedules` | 原名（MCP） | 本团队定时规则（可按 `todoId`）：规则 id、周期、时区、下次运行、上次触发与结果、机器、Agent |
| `schedule_todo` | 原名（MCP） | `{todoId,kind,minute?,hour?,weekday?,at?(ISO 8601，无偏移时按 tz 墙钟),tz?(缺省为用户时区),machineId?,agentId?,thinkingLevel?}`；仅 owner。`scheduleId` 编辑已有规则为重建（依据 changelog「The chief and the schedule tools can create or edit a rule」）。错误 not_owner/schedule_limit/time_past/agent_not_in_team 转成文字；结果回报下次运行时间 |
| `unschedule_todo` | 原名（MCP） | `{todoId,scheduleId?}`；缺 `scheduleId` 时删该 todo 全部规则；仅 owner |

Chief 提示加入「按用户明确要求设定定时、自己的主意先问」（llms-full.txt「Schedules」「Chief › Scheduling in plain words」）以及用户时区和当前时间行（changelog「Chief: time awareness」）。本地时区取服务端进程时区（桌面版即用户本机）。Chief 创建、启动与设置定时规则时自动关注该 todo；已有关注不会被自动调用覆盖。定时规则仍存在时，任务结束后保留关注。

当前普通 Chief 轮次还注册卡片资源读取 `secrets/skills/mcp_servers/providers/topics`、安全输入 `set_secret/update_team` 和七类删除提议工具，详见确认/输入卡；这些不是自动只读汇报的工具集。

未提供：`merge_builds`、`issues`/`pull_requests`/`workflow_runs`、`machines`、按需加载技能工具 `load_skill`、连接/模型服务的创建编辑、`set_wake`、`message_chief`、`update_topic_brief`、建项目/Agent。资源列表工具 `skills` 已提供，不能与“按需加载技能”混为一谈。

- Chief 提示（重建自 llms-full.txt「Chief」）：只编排不写代码；进度靠工具查询；用户要求才运行，自己的主意先用 ask_user 问答卡询问；`confirm_builds` 只在用户最新消息批准时调用；spec 四段式（原话引用、带来源的事实、带来源的约束、待定问题）；todo/项目用 `[#seq](todo:id)` / `[名称](project:id)` 标记引用；明确列出本地不可用的能力。
- `/messages` 的 `chips`（ChipRefs，types:3984）：按消息中的 `todo:`/`project:`/`skill:`/`doc:` 标记批量解析，只解析会话所属团队的实体；todos 附 `projectName`。前端：`components/todo/RefChip.tsx`（原版 ContentMarkdown 的 chip：todo 显示 TodoMention 图标+序号，项目显示项目徽标+名称，文档显示文档图标+标签），`components/chat/TurnTrailer.tsx`（TurnTrailer/ThinkingBlocks/TurnStatus：流式时转圈+耗时+tracePreview，展开为 `$ 工具 详情` 列表；结束为「完成 Ns」/「已被 X 停止」/截断提示）。悬停卡片未实现。

### 执行中插话（steer，阶段 4）

实现：`src/server/steering.ts`、`runs.ts`、`api.ts` 与执行器 IPC；原版调用点为 entry 模块 1461。适用于 Build 与 Chief 会话。

- `POST /api/conversations/:id/steer {content,clientMessageId?,runId?,interrupt?}`：运行中返回 `{messageId,createdAt}`，正文非空且最多 100000 字符，`clientMessageId` 为 1–80 位字母数字/下划线/连字符，`interrupt` 必须为 boolean。每会话 queued + held 最多 20 条（409 `steer_queue_full`）；指定的运行过期为 409 `run_view_outdated`。重复 id 与相同内容返回原记录，内容不同或已撤回为 409 `duplicate_message`。
- 按创建顺序在当前工具调用结束后送入同一 pi 轮；`interrupt:true` 仅中断正在执行的 bash，不取消该轮。`steer_pending` 事件携带队列记录；确认送达后以 `steer` 事件加入用户消息（`origin:'steer'`）。
- `DELETE` 同路径，JSON `{messageId}` → `{ok:true}`；不存在 404 `steer_not_found`，已送达 410 `steer_delivered`，执行器未确认撤回 503 `steer_retract_failed`；重复撤回幂等。成功发出 `steer_retract`。
- `/messages` 返回 `steerPending:[{messageId,content,createdAt,runId,status,reason?}]`。轮次正常结束/取消时未送达记录变为 held，分别带 `turn_ended` / `run_cancelled`；重启保留待处理记录，已提交正文不丢失。
- 消息到达时该轮已结束则走下一轮入口：Build 在 confirm/review/failed 继续原轨道，Chief 开新一步，返回 `{ok:true,runId}`；不会因为插话自动确认计划或合并。旧 Build 拒绝，Build 的待完成物理回退先处理。Chief 的 `message_todo` 工具仍不支持运行中插话/interrupt，不能与此 UI/API 能力混同。

### 问答卡（阶段 4）

原版依据：types:2047–2100、2490–2505、3487–3495，web QuestionCard 的 questionAnswer 提交（entry:169650–169683）和本地原文 /docs/chief 与规划提问说明。窄模块 packages/types/src/question.ts 保存协议和共享选择/格式化助手；服务端 questions.ts 自写校验、作用域和持久化，不声称恢复了云端 sink。

- 平台工具 ask_user 对计划/执行轮与 Chief 开放；参数 questions[1–3]，每题 question、可选 header/multiSelect、options[2–4]{label,description?}。自动加入“其他”自填行，原哨兵为 __other__，不会与字面 Other 选项碰撞。不传客户端 todoId/团队/会话控制权限，作用域来自当前执行步骤。
- 每轮以 question-runId 为固定文档 ID 去重，content 是不可变 JSON{questions,todoId?}，kind:question、runId、agentId、teamId 与本地 questionScope/questionPhase/answerSide。BuildRun.questionDocIds 登记引用，轮次结束调用 withQuestionRefs 补齐模型遗漏的 [Question](doc:id)，中断重启同样修复缺失引用。
- 提问结束当前轮次并停在人工关口，释放执行器任务占用；不等待用户时长期挂着模型请求。直接复用 pi 的工具 terminate、sequential 和 abort，保留成功工具结果，并阻止同一 assistant 批次中 ask_user 后面的工具继续执行。未成功的提问不触发停轮。
- 计划轮只提问时不把问题回复兜底成计划，不创建 planDoc，不显示确认按钮；用户回答后生成计划仍需人工确认。执行轨提问也只停在 review，回答不会自动完成或合并。
- Build 回答沿用 POST /api/builds/:b/steps：{action:revision,side,questionAnswer:{docId,answer:[{chosen,other?}]},feedback?}。Chief 回答沿用 POST /api/teams/:t/chief/threads/:thread/steps：{questionAnswer:{docId,answer}}，无需 content。服务端从原问题与合法选择重建 Q:/A:，忽略伪造的客户端反馈文本；用户消息 origin:answer。答案一题一项/多项规则、允许的标签、去重与 other 非空（最多 8000 字）均校验，未填完 400 invalid_question_answer。
- 答案先验证父会话/团队、最新 Build、当前关口、模型与机器，再与接受下一轮的用户消息在同一 SQLite 事务中记录 answer/answeredAt/answerRunId。接受前失败保持未回答；接受后模型报错不撤销用户已给出的答案。重复或撤回后提交 409 question_closed；错误会话/团队 404 question_not_found；繁忙/过期运行沿用 run_active/SUPERSEDED_BUILD_ERROR。重启后的失败规划可根据卡片记录的 plan 轨道继续，不会按 failed 的默认执行轨误开代码权限。
- Chief 的 close_question{docId,note} 只撤回本主题尚未回答的卡片，保存 closedAt/closedNote、展示撤回原因；不能撤回其他主题、其他团队或已回答卡片。撤回不伪造答案。删除 Chief 主题也清理其文档，重置 Build 沿用既有文档清理。
- UI 共享 DocumentCard/QuestionCard，显示单选、多选提示、自填、提交前完整性校验、已回答即时折叠与展开只读。草稿仅在当前 renderer 会话的正常路由导航间保留，未提交不写数据库；完整刷新会清除草稿。问题原文和已提交答案跨重启保存。终态不继续轮询；接收 document 团队事件与未答卡片的轻量定时刷新。旧 Build 卡片不可回答，其他会话引用只读。

范围：不向独立审核或合并冲突临时轮开放 ask_user；这些轮次保留既有失败/人工审阅路径。Chief 转发卡片的跨会话直接代答、监控唤醒、问题通知未接入；Build 回退会重新打开被删轮回答的问题卡（阶段 5「检查点回退」），Chief 主题回退未接入。平台只校验选择合法与轮次边界，不能保证真实模型提出问题的质量；测试模型为本机确定性端点。

### 确认卡与输入卡（阶段 5）

原版依据：types:2049（DocumentKind）、2508–2531（ConfirmItem/ConfirmPayload/InputPayload/SetSecretInput）、2566–2573（UpdateTeamInput）、2639–2646、2811–2815（密钥上限）；web ConfirmCard 模块 1398（`POST /api/documents/:id/decision {decision}` → `{failed?}`，entry:167295）、InputCard 模块 1401（`POST /api/documents/:id/input {decision,…}`，entry:167745）、useDecisionRecord 模块 969、ownChiefScope 模块 1399、postChiefStep 模块 1140；llms-full.txt「Document kinds」「Secrets」「Chief」。窄模块 `packages/types/src/cards.ts`；服务端 `src/server/cards.ts`，删除与密钥校验与页面共用 `src/server/resources.ts`。提出卡片的工具定义、条目形状和标“local”的护栏为重建。

- 只在 Chief 主题中出现（原版 ownChiefScope）。远程工具与 ask_user 同一传输：`delete_todos{todoIds}`、`delete_agents{agentIds}`、`delete_secrets{secretIds}`、`delete_skills{skillIds}`、`delete_mcp_servers{serverIds}`、`delete_providers{providerIds}`、`delete_topics{topicIds}`（1–20 个，可带 reason）产生 `kind:'confirm'` 文档 `{action,items[{id,label,subtitle?,detail?}],reason?}`；`set_secret{name,description?,projectId?,secretId?}` 与 `update_team{name?,charter?}` 产生 `kind:'input'` 文档。另有只读 `secrets`（名称/id/范围/描述）及 `skills/mcp_servers/providers/topics`（名称与 id，不返回凭据）。提出即结束本轮（endsTurn），不删除任何东西。文档 id `confirm-<runId>`/`input-<runId>`，带 `runId`、`questionScope:'chief'`，复用问答卡的 `[Question](doc:id)` 引用补齐、崩溃修复和主题删除清理。不能删除 Chief 自己运行所用的 Agent，也不能通过卡片删除当前主题。删除技能/连接会清理 Agent 的对应授权；删除主题同时清理其消息、文档、插话及附件引用，并发布 `chief_thread_delete{threadId,v,seq}`。
- `set_secret` 的参数里没有 value；模型传 value 会被拒绝（pi 参数校验或服务端护栏）。值只经 `/input` 进入，立即用 store 的 AES-GCM 加密写入密钥表；文档、消息、team/会话 SSE、模型请求和数据目录文件都不出现明文（测试逐个扫描）。
- `POST /api/documents/:id/decision {decision:'confirm'|'cancel'}` → `{ok:true, failed?:[itemId]}`；`POST /api/documents/:id/input {decision:'submit'|'cancel', …}`：set_secret 带 `{value?, description?}`（create 必须有值，update 留空保留原值；≤64 KiB，名称规则/重名/50 条上限同密钥页），返回 `{ok:true, secretId, name}`；update_team 带卡片上的 `{name?, charter?}`，name 写团队，charter 写本团队 Chief。决定写在文档 `answer:[{chosen:['confirmed'|'cancelled'|'submitted']}]`、`answeredAt`，在同一 SQLite 事务中比较并设置，只能用一次：再次提交 409 `card_decided`。确认删除先记录决定再逐项删除，单项失败进 `failed`。
- 可操作条件：文档属于该 Chief 主题、没有进行中的轮次（409 `run_active`）或待完成的 Chief 回退（409 `restore_pending`）、对话没有越过它（之后已有用户消息即 409 `card_expired`，对应原版「已过期」）。错误 kind/不存在 404 `document_not_found`，非法 decision 400 `invalid_decision`，其他 input action 501 `input_action_not_available`。
- 继续对话：与原版一致，客户端在决定成功后把本地化结果（如「已删除任务"…"。」「已添加密钥 X。」「已取消，保留了…」）作为下一条 Chief step 发出，模型在新的一轮里读到。

范围：本地已实现原版七类删除确认动作与 `set_secret/update_team` 输入卡。其余输入动作 add/update_mcp_server、add/update_provider、connect_app/github、create_external_project、send_feedback 未接入；Build 对话内的输入卡（原版 send_feedback）同样未接入。管理员限定（needs_admin）在单用户本地版不适用。

### 检查点回退（阶段 5）

原版依据：types:1464–1467（canRestoreInPhase）、1941–1951（RestoreCheckpoint）、2015–2027（pendingRestore/historyEpoch）、3572（restore_failed）；web 模块 718 postRestore（entry:70581）、消息恢复按钮（entry:166697）、版本菜单（模块 1441 entry:175165，`restoreMessageId`）及调用（entry:210325–210355）；机器 executeRestore（machine-dist.js:25400）、prepareConversationWorkspace restoreTo（executor workspace.ts:729：`reset --hard` + `clean -fd`）、truncateSessionFile（machine-dist.js:5476）、turnReport.sessionLeafEntryId（25286）；llms-full.txt「Conversations › Rewinding」「Plans and diffs」。窄模块 `packages/types/src/restore.ts`；服务端 `src/server/restore.ts`。

- `POST /api/conversations/:buildId/restore {toMessageId, documentId?}` → `{ok:true, historyEpoch, restored, error?}`（不含 `status`，避免模块 718 轮询）。`toMessageId` 必须是某一轮的开头消息（用户消息或 `${runId}:system` 通知）；Build 最初的任务消息、未知 id 400 `invalid_restore_point`；AI 审核的修订锚点 `${reviewRunId}:revision` 等同回到审核通知之前。带 `documentId` 时须与该版本的恢复点一致，否则 409 `run_view_outdated`。
- 仅 confirm/review/failed；有进行中轮次、合并或回退步骤时 409 `run_active`；已合并 409 `restore_submitted`；done 409 `restore_task_completed`；旧 Build 409 `SUPERSEDED_BUILD_ERROR`。Chief 回退使用同一路径，见下文。
- 效果：该轮及之后的消息、steer、由这些轮产生的 plan/changes/question 文档删除；被删轮回答的问题卡清除 `answer/answeredAt` 重新打开。`runs` 截到该轮之前，被删轮移到本地 `rewoundRuns`（用量仍计入）。`planDocId/changesDocId` 指向保留的最新版本；`headSha` 为最后保留轮的 checkpoint（丢弃/失败轮为其起点），`diffHash` 按 git 重新计算；阶段由最后保留轮推出（失败轮 → failed，审核 → 其关口，merge → review）。`historyEpoch` +1。
- 物理回退：Build 记录 `pendingRestore{commitSha, sessions{plan?,implement?}, at}`（本地扩展：每条 pi 会话轨一个叶子，null = 清空），随后立即在本机执行：只在 Build 自己的 worktree（数据目录 `worktrees/` 下、HEAD 在 `taskhive/<buildId>`）`reset --hard` + `clean -fd`，并把对应轨道最新的会话 JSONL 截到该叶子（找不到叶子则只留头部）。用户绑定的仓库、它检出的分支和其他 Build 不动。执行器在每轮结束时回报 `sessionLeafEntryId`，记在 BuildRun 上。失败时 `restored:false`（原版 `chat.restore_failed`：仅对话已回退），每个下一轮/合并/steer 入口先重试；未完成前新轮 409 `restore_pending`；连续 3 次失败后放弃并写 `restore_failed` 系统通知。启动时先完成被打断的回退。
- `GET /api/documents/:id/versions`（Build 的 plan/changes）每个版本附 `restoreMessageId` = 产生该版本那一轮之后下一轮的开头消息；最新版本在对话继续之前没有（原版提示「已是最新版本」）。UI：用户消息与系统通知行上的恢复图标（RestoreIcon，entry:108895）+ 确认框，恢复后原消息回到输入框；版本菜单里的「恢复到…阶段，保留…v{n}」。

Chief 主题回退（本地扩展）：

- `POST /api/conversations/:threadId/restore {toMessageId}` 返回同样的 `{ok,historyEpoch,restored,error?}`。仅接受该主题的普通用户轮次开头，不含执行中途的 steer 消息或 `automatic:true` 自动汇报提示；支持回到第一轮之前的空会话。传 assistant id、其他会话 id 或 documentId 为 400 `invalid_restore_point`，运行中为 409 `run_active`。
- `/messages` 为 Chief 附加 `restoreMessageIds:string[]`，前端据此显示恢复按钮并在确认后把原文放回输入框。`history_restored{historyEpoch}` 会话事件通知其他窗口重新读取消息，团队 `chief_thread` 事件更新主题状态。
- 删除目标轮及之后的消息、插话和生成文档；被删回答对应的问题卡重新打开。保留的确认/输入卡若已经决定，仍保持已决定，避免重复执行。工具已经完成的资源修改、任务、记忆、定时和用量不会撤销；确认框明确说明这个范围。
- 新 Chief 助手消息持久化 `userMessageId/sessionLeafEntryId`；会话按保留轮的叶子截断。旧消息没有叶子时，以 pi JSONL 的时间戳寻找目标轮之前的检查点，不按可能重复的文本匹配。写入先创建同目录临时文件再原子替换。`pendingRestore{leaf,at}` 先持久化，启动及下一轮入口重试；检查点缺失时返回 `restored:false,error:'restore_session_missing'` 或在截断前拒绝，后续新轮次返回 409 `restore_pending`，不会带着已丢弃上下文继续运行。

范围：跨机器延迟回退、外部运行时会话、Chief 代为回退与 `pendingSessionResumeAt` 未接入。Build 的 restoreMessageId 算法及 Chief 的本地恢复字段为重建。

### 本地机器登记（阶段 4）

原版依据：types:403–475、4670–4711，客户端模块 1077 的 `POST /api/machine/enroll` 与 desktop.machine.enroll，模块 1556 的活动接口。类型裁剪至 `packages/types/src/machine.ts`；本地实现不是原版远程 daemon/隧道。

| 请求 | 本地行为 |
| --- | --- |
| `GET /api/machine/identity`（本地） | 持久设备 deviceId、真实 hostname/platform/arch；设备 ID 与数据目录绑定，改名、移除、重启均不变 |
| `POST /api/machine/enroll` | `{teamId,deviceId,name}` → 原形状 `{machineId,teamId,token}`；只登记本机、单一团队；相同团队重复请求保持同一 id。首次登记时若有运行/准备中的任务，409 machine_busy；另一团队 409 machine_other_team，须先移除 |
| `POST /api/machine/activate`（本地） | bridge.enroll 使用原响应；校验设备的机器、团队与加密保存的 token，等待真实 fork 的 IPC ready，再持久化激活。凭据失效 403 invalid_machine_registration，启动失败显示 error/offline，不伪造在线 |
| `POST /api/machine/start`（本地） | bridge.start/takeOver 启动当前应用内执行器，不接管或停止外部 tds 进程。只对已有登记有效 |
| `GET /api/machine/state`（本地） | bridge.getState/onState 的实时数据：idle/starting/running/stopping/stopped/error、machineId/teamId/teamName、实际运行数和版本；main 附加日志路径并每秒推送变化 |
| `GET /api/teams/:t/machines[/:m]` | 裸机器数组/对象，团队内校验。isOnline 从当前 fork 已握手且登记已激活推导，不信任持久化的在线标志；硬件与资源来自 Node os/statfs，未知为 null；不会返回登记凭据 |
| `PATCH /api/teams/:t/machines/:m` | name（1–100 字）、buildEnabled（布尔）、maxConcurrentTasks（1–100 或 null 跟随全局）；只更新这些明确支持的设置，其余 400。关闭接单不终止已接受的轮次 |
| `GET /api/teams/:t/machines/:m/activity` | `{tasks}`，来自真实 queued/running Todo 与 Chief；不提供虚构历史或远程任务 |
| `DELETE /api/teams/:t/machines/:m` / `POST /api/machine/forget`（本地） | 有运行或准备任务时 409 machine_busy；否则移除登记、清空 Chief 机器选择，保留 Build、分支、文件、历史。发布 machine_delete{machineId,v,seq}；旧 token 不能激活新登记 |

登记与策略更新使用事务，machine 事件携带新 v/seq。准备、握手、运行数量和退出通过执行器状态订阅发布。存储中只保存登记、策略与加密 token；当前硬件、资源和在线状态是运行时采样。应用重开会连接已激活的登记，连接失败仍显示离线；不会续跑或自动批准之前的任务。没有登记时兼容既有本机执行；登记后默认选择也要经过团队、在线、接单和容量检查。失败为 machine_not_found（404）或 machine_offline / machine_build_disabled / machine_at_capacity（409），机器不存在、离线或关闭接单在初次受理时拒绝；容量满时任务进入持久队列，Chief 交互仍立即返回 machine_at_capacity。异步准备与排队派发前再次检查。

Build.pinnedMachineId 保留显式选择；Build.machineId、BuildRun.machineId 和 Todo.machineId 记录实际机器。review 的机器可单独选择，并进入 reviewRequest 供重试使用；合并冲突轮使用 Build 机器；干净落地仍无需模型或机器启动。Chief 保存选择并在每轮开始检查，run_builds 按 machineId 分组；agents 返回真实可用机器。启动/审核/Chief 使用已有机器选择器，离线或关闭接单的机器不能点选。设备登记不设置 shellEnabled/computerUseEnabled，也不接云端机器、SSH、设备码认证、CLI 常驻服务或外部 Agent 运行时。

### 技能、连接与密钥注入（阶段 5）

服务端组装每个步骤时，把执行该轮的 Agent 的授权解析成原版步骤字段（ModelMachineStep，types:4500–4626），经 fork IPC 的 `run` 消息交给执行器（`src/shared/executor.ts`）。步骤只在内存与 IPC 中，不落盘；解析见 `runs.ts` 的 `capabilitiesFor`，任务轮次经 `taskRuns.ts` 的 `withCapabilities`。

| 字段 | 来源与规则 | 执行器行为（machine-dist.js 对应位置） |
|---|---|---|
| `skills[{id,name,description,updatedAt,files[{name,content}]}]` | AgentActor.skills 中本团队的技能行；原版只给文件元数据和签名下载 URL，本地直接内联存储的文件内容。缺 SKILL.md（不区分大小写）的技能跳过 | 每步写入 `<数据目录>/pi/step-skills/<stepId>/<skillId>/`（只读），SKILL.md 统一写作该名；作为 pi Skill（source `tds-skill`、scope `temporary`）经 `skillsOverride` 交给资源加载器（materializeSkills ~4365、createSession2 ~24942）。步骤结束即删除；执行器重启后的首个步骤前清理崩溃遗留。原版按 (id, updatedAt) 缓存 7 天，本地不缓存 |
| `repoDir` | 任务/审核/合并轮为该轮的检出目录；Chief 无 | 仓库内 `.pi/skills`、`.agents/skills` 经 `additionalSkillPaths` 一并加载；同名时团队技能优先（repoSkillDirs/mergeSessionSkills ~5538）。其他用户级技能不加载（`noSkills`） |
| `mcpServers[{id,label,slug,transport,url?,command?,args?}]` + `mcpServerCredentials[{id,credential}]` | AgentActor.mcpServers 中本团队、配置完整的连接；凭据在组装时解密：http → `{type:'http',headers}`，stdio → `{type:'stdio',env}`。解密失败的连接没有凭据项。普通任务/审核与用户发起的 Chief 轮次按授权携带；自动只读汇报不注入这些能力 | 会话打开前逐个连接（超时 15 s），`tools/list` 后每个工具注册为 pi 直接工具 `mcp__<slug>__<tool>`（截到 64 字符），并加入工具白名单；同名丢弃。无凭据、连接或列表失败只记警告（日志只含 slug 与错误），本轮没有该连接的工具，不使步骤失败（connectMcpServers ~4843、mcpToolDefinitions ~4894）。调用超时 60 s；isError/连接错误以工具文本返回模型（makeMcpTool ~4926）。stdio 进程只继承 HOME/LOGNAME/PATH/SHELL/TERM/USER（Windows 对应集合）与连接自身的 env，看不到执行器环境和密钥。步骤结束、停止、关闭时关闭连接（stdio 进程组 SIGTERM→SIGKILL）；停止发生在连接中途时放弃剩余连接；工具列表也传递停止信号；关闭前等在途 notifications/cancelled 发送完成（最多 1 秒），之后即使服务不响应仍关闭 |
| `secretEnv{NAME:value}` | 仅给带 `bash` 的步骤（执行、修改、合并冲突轮）。AgentActor.secrets 为 id 列表或 `['*']`（ALL_SECRETS）。可见范围：本团队的团队级密钥 + 本轮所属项目的密钥；同名时项目级覆盖团队级。按 id 授权时只取被授权的那一行。解密失败的密钥跳过 | 只经 bash 工具的 `spawnHook` 合并进子进程环境（~25124）；不进入提示、会话文件、MCP 进程 |
| `secretNames` → 系统提示 | 与 `secretEnv` 同一集合的名称与说明 | 原版字段 `secretNames{name,description}`（types:4530）的提示措辞不可得；本地写成 `appendSystemPrompt` 末尾的一段自写说明（列出 `- NAME: 说明`，要求只按名称使用、不打印不写入文件），值不进入提示 |

指向已删除或其他团队行的授权在组装时丢弃，不报错（llms-full.txt「Removing a connection」）。流式输出与持久化消息不做脱敏：与原版文档一致，模型若让 bash 打印密钥值，它会出现在工具输出里。Agent 的可选工具授权（`tools`：remote_shell、merge_branch、create_tag、push_branch、create_skill、update_skill，AGENT_CONFIGURABLE_TOOLS）照常保存，但本地尚无这些工具的实现，步骤不注入；Agent 详情页标注了这一点。原版的一键 OAuth 连接、`desktop` 独占租约（`tds mcp-exclusive`）、按对话 `/` 提及附加技能、`skills`/`load_skill` 工具未实现。

### 附件（阶段 5）

附件以 `![名称](attachment:<key>)` 标记写在消息正文和 todo spec 里（types:3170–3412；`packages/types/src/attachments.ts`、`packages/core/src/attachments.ts`），key 为 `attachments/<teamId>/<token>.<ext>`（ATTACHMENT_KEY_RE）。服务端 `src/server/attachments.ts` 在 `api.ts` 解析请求体之前处理以下路由（multipart 二进制不能走通用 `readBody`）：

| 路由 | 请求 | 响应与规则 |
|---|---|---|
| `POST /api/uploads/grant` | UploadGrantRequest `{kind:'attachment', teamId, fileName, mimeType, size}` | UploadTarget `{uploadUrl:'/api/teams/<t>/attachments', grant:null, key:''}`（types:3383，无上传 Worker 时的同源路线；key 由下一步铸造，故为空）。类型不在白名单 415 `attachment_unsupported`；超限 413 `attachment_too_large` + `maxBytes`；其他 kind 501 |
| `POST /api/teams/:t/attachments` | multipart，字段 `file` | `201 {key}`（原版 legacy 路由契约）。类型按 resolveUploadMimeType（先文件名后声明类型）判定；图片 5 MB、文档 20 MB（maxBytesForExt），先查 Content-Length；内容校验：png/jpg/gif/webp/pdf/OOXML(zip)/OLE 魔数，文本类须为合法 UTF-8 且无 NUL，不符 415。本地用户不是该团队成员 404 |
| `GET /api/attachments/preview?key&name` | | `{key, mode, downloadUrl, sizeBytes, createdAt, token, fileName}`（模块 1210 读取的形状）。`mode` = attachmentPreview(key) ?? `'download'`（原版取值未见，按 PREVIEW_BY_EXT 重建）。key 不合 ATTACHMENT_KEY_RE 400，非成员团队或不存在 404 |
| `GET/HEAD /api/attachments/raw/<token>/<key>` | `?download=1&name=` 可选 | 读授权 token = HMAC(key, 过期)，有效期 DOWNLOAD_GRANT_TTL_SECONDS（600 s），只对签发它的 key 有效，否则 403。图片按原类型、PDF 按 application/pdf 内联；文本类一律 `text/plain; charset=utf-8` + `sandbox` CSP（html 只显示源码）；Office 只作下载。`download=1` 时 `Content-Disposition: attachment` |

存储：字节在 `<数据目录>/attachments/<teamId>/`（0600），元数据在 `attachments` 集合（id = key）。路径只由合法 key 生成，不会越出该目录。清理：删除 Chief 主题、todo（含 reset 丢弃的 Build）和项目时，先收集其行引用的 key，删除后对已无任何存活行（todo spec、消息、steer、文档、Build 提示、定时模板）引用的 key 删除文件与元数据，并删除执行器为这些对话复制的文档；一天以上无人引用的上传（未发送的草稿、改 spec 时去掉的附件）在之后的上传时清扫（每小时至多一次；`sweepAttachments` 导出供测试注入时钟）（代替原版 referenceStatus pending→orphaned，types:2117）。

到达模型：`dispatch`（runs.ts）为每个步骤设 `ExecutorStep.attachments = {root, teamId, dir}`，团队取自对话（主题或 Build）。执行器 `src/executor/attachments.ts` 在 prompt、steer、续发时解析标记，只认本团队 key：图片作为 pi 图片内容（`session.prompt(text,{images})` / steer 内容数组，machine-dist.js ~25270/25327）；模型 `input` 不含 `image` 时 pi 自己换成 `(image omitted: model does not support images)`（pi-ai transform-messages.ts:12，即 AgentModel.image 注释所说）。文档复制到 `<数据目录>/pi/attachments/<conversationId>/`（不在 worktree 内，不会进检出提交），正文末尾附 `Attachments:` 清单（名称、key、本地副本路径或"已附图片"/"不可用"）；该清单只进模型请求，不进持久化消息。每个步骤带本地 `attachment` 工具（原版同名工具返回 ~10 分钟下载 URL，llms-full.txt Chief 工具表）：图片返回图片内容，文本类返回正文（截 512 KB），PDF/Office 返回本地副本路径并说明本地无文本提取。

## 5. 资源页面

| 接口 | 响应形状 / 读取字段 | 证据 |
|---|---|---|
| `GET /api/teams/:id/providers` | `{providers:[],presets:[]}` | 模块 1567，entry:198543 |
| `GET /api/teams/:id/models` | `{models:[],recommended:null \| {provider,modelId}}`；本地按服务商创建时间、其模型顺序推荐第一个 | entry:198544；引导读取 recommended：entry:126497 |
| `GET /api/teams/:id/machines` | 裸数组 | 模块 1076，entry:121611 |
| `GET /api/teams/:id/machines/:machineId/activity` | `{tasks:[]}` | entry:196256 |
| `GET /api/teams/:id/mcp-servers` | 裸数组 | entry:194635 |
| `GET /api/teams/:id/secrets` | 裸数组 | entry:199646 |
| `GET /api/skills?teamId=:id` | 裸数组 | entry:202305 |
| `GET /api/teams/:id/skills/:skillId` | 裸 Skill 对象 | entry:200269 |
| `GET /api/schedules?team=:id` | 裸数组 | entry:204286 |
| `GET /api/teams/:id/agents/memory-counts` | 对象 `{[agentId]: 未过期条目数}`，没有条目的 Agent 不出现 | entry:191695、206252 |
| `GET /api/teams/:id/agents/:agentId` | 裸 Agent actor 对象 | entry:191706 |
| `GET /api/teams/:id/agents/:agentId/tasks` | 裸数组 | entry:191831 |
| `GET /api/teams/:id/agents/:agentId/memories` | 裸数组 `AgentMemoryEntry[]`，按 updatedAt 新到旧；其余记忆路由见下「Agent 记忆（阶段 5）」 | 模块 1395，entry:165730 |

创建 Agent：`POST /api/teams/:id/agents`，提交 `{displayName,provider,modelId,thinkingLevel,runtime?}`，返回至少 `{id}`。Agent actor 字段包括 `id,type:'agent',displayName,description,runtime,provider,modelId,thinkingLevel,avatarUrl,skills,mcpServers,secrets,locked`。更新 `PATCH` 同一实体路由，`DELETE` 删除后重新载入成员。

团队设置：`/onboarding` 重定向 `/?setup=1`，全局设置弹窗计算已登记机器、模型、Agent 和项目状态。Chief 首次发送前要求三步全部完成，Build 启动只要求已有机器和模型；服务端在启动请求缺少机器或模型时兜底返回 `409 setup_required`，不产生消息或 Build。登记后临时离线仍返回 `machine_offline`，不回退为设置未完成。外部 CLI 尚未接入，当前只有 Pi 模型目录可满足运行时步骤。详细规则见 [ONBOARDING-SETUP-GAP.md](ONBOARDING-SETUP-GAP.md)。

Provider 创建：`POST /providers`，内置 API key 提交 `{kind:'builtin_api_key',providerId,apiKey,verify:boolean}`；自定义提交 `{kind:'custom',providerId,label,baseUrl,api,authHeader?,models,apiKey?,verify}`（模块 1122、1124，entry:128238、128752）。模型读取 `provider,modelId,label,contextWindow`。本地服务端不回传 API key；`verify:true` 返回 501 `provider_verification_not_implemented`，实际模型探测与验证经桌面主进程桥接。

本地设置状态同步：服务商创建/修改发布 `provider {doc,v}`，删除发布 `provider_delete {providerId}`，后者为资源行 id。设置层收到后重新拉取模型目录；事件与 HTTP 响应均过滤加密凭据。

Secret 创建：`POST /secrets` 提交 `{name,description,value,projectId?}`；更新 `PATCH /secrets/:id` 提交 `{description,value?}`；列表无需返回明文 value（entry:199949）。

Skill 上传：multipart `POST /api/skills` 或 `PUT /api/teams/:id/skills/:skillId`，字段 `teamId,name,description,file`（多个 file，文件名保留相对路径）。证据 entry:201690。Skill 列表渲染直接读取 `files.map(...)`，实体需要 `files:[]`；每项至少 `name`，另有 `name,description,id,updatedAt`。

### Agent 记忆（阶段 5）

原版依据：类型 types:2648–2688（`AgentMemoryEntry` 与上限常量，窄模块 `packages/types/src/memory.ts`）、3555–3559/3581–3609/3625（`memory_changed` 通知、`summarizeMemoryOps`）、4066–4069（`BuildRun.memoryOps`）、2788 与 1653（历史 = `{commits: ProjectCommit[], nextCursor}`）；前端模块 1395（AgentMemories：列表、版本、对比、编辑、删除）、748（filter/sort）、751（diffText）、Chief 设置记忆页 entry:164960–164988、通知行 entry:180785–180812；产品文档 llms-full.txt「Memory」「Context and persistence」「Agents」、MCP 表 `agents` 行与 changelog 4329/4472/5030/5098/5107/5145/5189/5190。原版服务端代码不可得：工具描述、`<memory>` 块排版、结果措辞和提示阈值按文档重建。

| 接口 | 行为 |
|---|---|
| `GET …/agents/:a/memories` | 该 Agent 在本团队的未过期条目 |
| `GET …/memories/:m` / `?ref=<sha>` | 当前条目 / 某一版本时的条目；版本不属于该条目 → 404 `memory_version_not_found` |
| `GET …/memories/:m/history` | `{commits:[{sha,shortSha,authorName,authorEmail,authoredAt(秒),subject}], nextCursor:null}`，新到旧；首项即最新版（前端以 `''` 指代） |
| `PATCH …/memories/:m` | 管理员；`{title?,content?,reason?}`（≤80 / ≤1200 / ≤500，非空），内容无变化时原样返回；凭据形态 → 400 `memory_credential`；作者为当前用户、subject 带 reason |
| `DELETE …/memories/:m` | 管理员；`{ok:true}`，连同版本行删除 |
| `POST …/memories` | 405：人只审核和更正，不手写新条目 |

非管理员写 → 403 `forbidden`；他队/他 Agent 的条目 → 404（`not_found` / `memory_not_found`）。

存储：`memories` 集合一行一条，`memory-versions` 每次写入追加一行（原版是 `_agents` git 仓库里的一文件一 commit；本地 sha 为随机 40 位十六进制，每条最多保留 50 个版本）。过期条目不列出、不计数、不注入，并在该 Agent 下次 save/delete 时清除。删除 Agent 不删除其记忆（与原版一致：保留但不再注入）。

工具（服务端远程工具，与 Chief 工具同一传输）：

| 工具 | 参数 | 规则 |
|---|---|---|
| `save_memory` | `memoryId?, title, content, projectId?, expiresAt?` | 新条目需 title+content；带 memoryId 时为改写，缺省字段保留，`projectId:''`/`expiresAt:''` 清除。projectId 须属本团队。拒绝私钥与 `sk-`/`ghp_`/`github_pat_`/`AKIA`/`xox?-` token；满 100 条拒绝并要求合并。结果附用量（条数、注入预算占比，≥80% 时提示整理）与提示：7 天内写 ≥5 次、无 expiresAt 的状态快照（≥2 个 SHA 或 #/PR 编号）、与已有条目字符二元组相似度 ≥0.4、非回环 IP 或密钥文件路径 |
| `delete_memory` | `memoryIds[1–20]` | 逐条结果；不属于自己的 id 记为未找到 |
| `memories` | `memoryIds[1–20]?` 或 `query?` | 读全文（用于仅标题行）或列出索引 |

注入：每轮把 `<memory>` 块追加进 `appendSystemPrompt`：执行/规划/修订轮为本项目条目 + 团队级条目，Chief 为全部条目（各注明范围）；按 updatedAt 新到旧，超出 10,000 字符预算后其余降为仅标题行。规划、执行、修订、合并冲突轮和 Chief 轮有三个工具；独立 AI 审核轮只注入记忆、不给工具（保持只读工具集）。执行/规划/修订轮与 Chief 轮在任一上限 ≥80% 时附 `memory_maintenance` 系统提示，按 Agent 限频：24 小时内不重复，此后需比上次提升 20 个百分点，或上次标记满 30 天。

通知：工具调用把 `c|u|d:<id>` 依序记入该轮的 `BuildRun.memoryOps`（Chief 轮在进程内记）；该轮回复写入后，`summarizeMemoryOps` 不为零时写一条 `role:'system'` 消息 `{kind:'memory_changed',agentId,created,updated,deleted}`（id `<runId>:memory`），排在回复之后。Chief 的 `agents` 工具输出每个 Agent 的记忆条数。

前端：Agent 页「记忆」标签与 Chief 设置「记忆」页使用 `components/memory/AgentMemories.tsx`；Build 对话与 Chief 对话以 `MemoryChangedNotice` 渲染通知，链接到该 Agent 的记忆标签；团队页卡片计数读 memory-counts（已有）。

未实现：原版 Chief 的每小时整理唤醒（本地改为在 Chief 下一轮提示中附同一整理提示）、Claude Code 运行时的 MEMORY.md 说明（本地没有外部运行时）、历史分页（本地一次返回全部版本）、编辑/删除的会话引用写入 commit。

### 定时（阶段 5）

原版依据：类型 types:1768–1815（`TodoSchedule`、`TodoScheduleOutcome`，窄模块 `packages/types/src/schedule.ts`）、1432–1434（定时接管未完成 Build）、1957（`triggerSource:'schedule'`）、3961–3968（`triggerBy`、无 actor 的取消）；前端模块 1590（列表 entry:204286，删除 entry:204292，行与结果圆点 entry:204113–204232）、ScheduleEditModal 保存（entry:121115–121131）；产品文档 llms-full.txt「Schedules」「Machines」与 changelog。原版服务端不可得，下表「重建」项为按文档推出的本地实现。

| 请求 | 形状 | 来源 |
| --- | --- | --- |
| `GET /api/schedules?team=:id` | 裸数组；每行为规则 + 仅响应字段 `todo:{id,seqNum,title,phase,ownerId,projectName}`，todo 已删时 `null` | 原版 |
| `POST /api/schedules` | `{todoId,kind,minute?,hour?,weekday?,at?,tz,machineId,agent}` → 201 规则（同列表行形状） | 原版请求；响应形状重建 |
| `PATCH /api/schedules/:id` | 同上不含 todoId；带 `kind` 时替换整组周期字段，未给的 machineId/agent/tz 保留；`nextRunAt` 从当前时间重算 | 原版请求；合并规则重建 |
| `DELETE /api/schedules/:id` | `{ok:true}`；todo 已删的孤儿规则任何可见者可删（原版「任务已删除 → 移除」） | 原版 |

字段：`id,teamId,projectId,todoId,kind,minute/hour/weekday|at,tz,machineId,agent{agentId,thinkingLevel?},nextRunAt,lastFiredAt?,lastOutcome?,createdBy,createdAt,updatedAt` 为原版；`v` 与 `lastError`（失败/离线原因码，仅本地诊断与 Chief 读取）为本地。只保存当前 kind 用到的字段（weekday 0=周日）。

错误码：`invalid_kind/minute/hour/weekday/at/agent` 400、`invalid_timezone` 400、`time_past` 400、`agent_not_in_team` 400、`machine_not_found` 404、`todo_not_found`/`schedule_not_found` 404、`not_owner` 403（仅 todo 当前 owner 可增改删，types:1799）、`schedule_limit` 409（每团队 10 条，llms-full.txt）。前端已有的映射为 apiErrors 中的 `schedule_limit`/`time_past`/`agent_not_in_team`/`not_owner`/`invalid_timezone`。

团队事件（本地扩展，原版列表不订阅）：`schedule{doc}`（建/改/每次触发后，doc 为列表行形状）、`schedule_delete{scheduleId,todoId,v}`。触发产生的 Build/Todo 照常发 `build`/`todo`。

调度（`src/server/schedules.ts`，重建）：

- 下次运行按规则 `tz` 的墙钟计算（Intl，无自带时区库）：每天 09:00 跨夏令时仍是 09:00；不存在的墙钟时间（春季跳时）按跳过的长度后移（纽约 02:30 → 03:30 EDT）；重复的时段（秋季回拨）取较早一次，按小时规则在回拨小时内运行两次。
- 服务端进程内一个循环，每分钟整点后约 200ms 扫描一次；`index.ts` 启动，`closeStreams` 先停止它并等待进行中的扫描。测试注入时钟、关掉计时器，直接调 `sweepSchedules()`。
- 每条到期规则每次扫描只认领一次：写 `lastFiredAt`，周期规则重锚到当前时间之后的下一次；错过的周期不补跑（llms-full.txt「Missed cycles never pile up」）。重启后过期规则在下一次扫描触发一次再重锚。是否对长时间过期的规则放弃本次运行，文档未说明，本地选择触发一次。
- 单次规则保持其 `at`，每次扫描重试，直到运行真正启动后删除自身（types:1797）。
- 触发 = 用户的开始入口 `startBuilds`（module 1163），`withPlan:false`（「Run now」：不规划、不停在确认，变更停在 Review 等 owner），`triggerSource:'schedule'`，首条消息 `triggerBy:'schedule'`，规则的 agent 写入 todo 的 assignment.build，`machineId` 作为 Build 的 pinnedMachineId。
- 结果：todo 已关闭或开始时阶段竞争 → `skipped_busy`；规则与 todo 都无可用 Agent → `skipped_no_agent`；自动选择且登记的机器离线/关闭接单 → `skipped_offline`；本机并发已满 → `skipped_quota`（本地没有团队配额，用机器容量替代）；固定机器离线、未绑定仓库、模型未配置、todo 已删等 → `failed`（不跳过，与原版「pinned 规则立即失败」一致）。未登记机器时沿用既有本机执行。
- 接管：上一 Build 仍在运行或停在 confirm/review 等关口时，新周期新建 Build 并停止旧轮（无 cancelledBy）；旧轮结束不再改动已指向新 Build 的 todo。正在落地或解决合并冲突时不接管，记 `skipped_busy`。
- 删除项目时级联删除其规则（含孤儿规则，按 `projectId`）；删除 todo 不删规则，列表显示「任务已删除」供移除（原版行为）。
- 已接通：定时派发失败生成本地 `schedule_failed` 通知；通过 Chief 创建/编辑规则时自动关注任务，已有关注保留，定时规则仍存在时保留持续关注。调度失败通知以 `lastFiredAt/lastOutcome/lastError` 去重，不把每次扫描重复记为失败。
- 未实现：失败邮件、独立 Chief 定时唤醒和云端配额；本地通知列表位于设置 → 通知，`/inbox` 仍为工作台兼容重定向。

## 6. 设置与用量

- `/api/user/me` PATCH 接受 `{name}`、`{pinnedProjectIds}`，以及通知设置字段；成功后原版保存/刷新本地 session。
- `POST /api/teams` 提交 `{name}`，返回裸 Team（entry:206972）。
- `PATCH /api/teams/:id` 接受 `{name}`、`{avatarStyle}`（entry:207159）。
- `/api/teams/:id/plan` 返回对象；`limits` 为原版套餐字段集合。原版 free/pro 分支较多，本地版需集中变更，不能仅伪造一个未定义套餐名字。
- `/api/teams/:id/runtime-usage/tokens?...` 返回 `{runtimes:[],days:[],week:Range,days30:Range,year:Range}`；区间键已对齐模块 1588 的 tabs。Range 读取 `from,to,runs,calls,total,byModel`，`byModel` 按实际调用聚合（无数据时为空数组），total 含 `inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,costUsd`；返回 null 会一直显示骨架，不算页面成功加载（entry:203133）。
- `GET /api/user/api-keys`、`GET /api/user/mcp-tools` 均返回裸数组（entry:204734）；前者实体读取 `id,name,prefix,mcpTools,gitScopes`，后者工具读取 `name` 等说明字段。`PATCH /api/user/api-keys/:id` 接受 `{mcpTools?:string[],gitScopes?:string[]}`；同路径 DELETE 吊销。`/api/push` 为通知设置子页依赖。

### 数据备份与恢复（阶段 5，TaskHive 独有，`src/server/backup.ts`、`backupFormat.ts`）

原版数据在它的云端，没有面向用户的备份，因此这里没有原版契约可循；全部为本地设计。入口：设置 → 通用 → 「数据」（新增本地数据区域）。

- `GET /api/local/backup` → `{kdf:{name:'scrypt',N,r,p},cipher:'aes-256-gcm',minPasswordLength:10,extension:'.taskhive-backup',phase:'idle'|'creating'|'restoring'|'pending',pending|null,lastRestore|null,backupsDir,canRelaunch}`。
- `POST /api/local/backup {password,confirmPassword}` → 201 `{name,size,createdAt,downloadUrl,documents,roots}`；文件名 `TaskHive-YYYY-MM-DD-HHmm.taskhive-backup`（本机时间）。400 `backup_password_required|backup_password_too_short|backup_password_mismatch|backup_password_too_long`，409 `backup_busy`。
- `GET /api/local/backup/download/:token` → 加密文件（`Content-Disposition: attachment`），经原版下载保存对话框（`downloads.ts`）落盘；10 分钟内可重复下载，之后 404 `backup_expired`；服务关闭即删除。
- `POST /api/local/backup/restore`：请求体就是备份文件（流式读取，不经 8 MB 的通用 body reader），密码放在 `x-taskhive-backup-password`（UTF-8 的 base64，不进 URL）。200 `{ok:true,restart:'relaunching'|'restart_required',safetyCopyPath,backupCreatedAt,stagedAt,files,bytes}`。400 `backup_wrong_password`；422 `backup_corrupted|backup_not_a_backup_file|backup_unsupported_version|backup_invalid_contents`；413 `backup_too_large`；409 `restore_blocked_active`（有运行/合并/检查点回退/Chief 轮次或排队任务）、`restore_pending_restart`、`backup_busy`。
- `POST /api/local/backup/restore/cancel` → `{ok:true}`；409 `restore_not_pending`。
- 恢复已暂存时，其它所有非 GET 请求返回 409 `restore_pending_restart`（暂存中为 `restore_in_progress`）。

文件格式：`"THBACKUP"` + u32 头长 + 明文 JSON 头（format、version 1、appVersion、createdAt、kdf {N,r,p,salt}、cipher {chunkSize,noncePrefix}、keyCheck），之后是记录 `u32 len | 密文 | 16 B tag`。密钥 `scrypt(password, salt, 64, N=2^18, r=8, p=1)`：前 32 字节作 AES-256-GCM 密钥，后 32 字节只用于 keyCheck（HMAC-SHA256 截 16 字节，用来区分密码错误与文件损坏）。明文 = gzip(归档)，按 1 MiB 分块；第 i 块 nonce = noncePrefix(7) | i(u32) | final(u8)，AAD = 头的原始字节。归档 `"THARCH01"`，条目 dir/file（路径、mtime、大小、内容），以 0x00 结束；解包只接受固定根下的相对路径，文件以 0600 独占创建。

内容：`taskhive.sqlite`（运行中用 node:sqlite `backup()` 取得的一致快照）、`secrets.key`、`attachments/`、`pi/sessions/`、`pi/attachments/`、`chief/`、`manifest.json`（各集合文档数、各根文件数）。不含：`worktrees/`、`pi/step-skills/`、`pi/review-*.md`、`tmp/`、SQLite `-wal/-shm`、数据目录之外的日志与界面偏好。

恢复流程：校验密码 → 解密/解压/解包到 `.<data>.restore-staging` → 校验（manifest、密钥 32 字节、`integrity_check`、表结构、各集合计数与 manifest 一致、存在本地用户与团队、每个 `encrypted*` 字段能用暂存密钥解开）→ 改名为 `.<data>.restore-pending`。下次启动在打开存储前：当前数据目录整体改名为 `<backups>/pre-restore-<时间>-<随机>`，pending 改名为数据目录；打开存储后，数据目录位置变化时改写文档里的绝对路径与 pi 会话头的 `cwd`，再为现存任务的 Build 用其分支重建缺失的 worktree（`workspace.ts recreateWorkspace`：只 `git worktree add` 已有分支；同分支的登记目录已不存在时加 `--force` 替换该条登记；分支仍检出在存在的目录则跳过），结果写入 `local-runtime/last-restore`。Electron 下主进程设置 `globalThis.__taskhiveRelaunch`（`app.relaunch()+quit()`）；`npm run server` 返回 `restart_required`。

## 7. 原版路由完整清单

来源：Metro 模块 9，entry:128–208。共有 46 个模块入口，其中包含 `_layout` 和平台变体，归一化后 43 个页面路径。SPA 的实际 HTTP 前缀均为 `/app`。

| 页面路径 | 模块 ID |
|---|---:|
| `/account` | 1246 |
| `/admin/builds` | 1247 |
| `/admin/feedback` | 1249 |
| `/admin/users` | 1388 |
| `/api-keys` | 1389 |
| `/chat` | 1390 |
| `/chief/settings` | 1391 |
| `/diff-preview` | 1414 |
| `/document/[docId]` | 1422 |
| `/feedback` | 1429 |
| `/file/[projectId]` | 1430 |
| `/github/connect` | 1431 |
| `/github/connected` | 1434 |
| `/inbox` | 1435 |
| `/` | 1436 |
| `/login` | 1483 |
| `/mcp` | 1484 |
| `/onboarding` | 1485 |
| `/project/[id]/files` | 1486 |
| `/project/[id]` | 1501 |
| `/project/[id]/settings` | 1513 |
| `/project/new` | 1517 |
| `/qr/[requestId]` | 1519 |
| `/qr/scan` | 1520 / web 1535 |
| `/resources/agents/[id]` | 1536 |
| `/resources/connections` | 1550 |
| `/resources/machines/[id]` | 1556 |
| `/resources/machines` | 1560 |
| `/resources/mcp-servers` | 1565 |
| `/resources/members/[id]` | 1566 |
| `/resources/providers` | 1567 |
| `/resources/secrets` | 1570 |
| `/resources/skills/[id]` | 1572 |
| `/resources/skills/import` | 1574 / web 1581 |
| `/resources/skills` | 1585 |
| `/resources/usage` | 1586 |
| `/schedules` | 1590 |
| `/settings` | 1591 |
| `/team` | 1601 |
| `/team/new` | 1606 |
| `/team/settings` | 1607 |
| `/todo/[id]` | 1611 |
| `/upgrade` | 1628 |

`/models`、`/install` 出现在旧文档/链接中，但不是这份构建的模块 9 路由。可以增加兼容重定向，不能称它们为已经恢复的原版页面模块。

## 8. 范围与未决项

本地执行 SSE、Git、MCP 注入等已按上述契约实现，运行范围见 VALIDATION.md；未获得原版云端业务源码/数据库 schema，也未运行原版远端服务验收。原版字段与错误码有据可查的保留来源；本地新增行为、限制和重建值分别标注，不宣称恢复了原版服务端。

当前未接入核对清单生成、任务主动联系 Chief、Chief 定时唤醒/主题简报、其余输入卡动作与可选工具授权对应的工具。Chief 章程提示注入与独立压缩模型选择已接通并通过真实 pi 长对话回归。PR/托管推送、云机器和 OAuth 仍在本地版排除范围。未实现的操作通常返回明确非成功错误；少数只读兼容端点（如 checklist、Agent tasks、skill history）仍返回空数组，仅代表无本地数据，不代表执行能力已实现。未知接口为 501，缺失实体为 404。

七类确认卡和 Chief 回退已有真实 pi/SQLite/API 与桌面交互验收，具体结果见 VALIDATION.md；HTTP MCP JSON/SSE、会话/协议头、分页、认证轮换、失败和停止清理已专项验证。另用 DeepSeek `deepseek-flash` + 公共 DeepWiki 验证真实只读规划，其他模型/私有 MCP/OAuth 仍待联调。


### 外部 Runtime 补齐（2026-11-02）

- `GET /api/teams/:id/runtimes`、`POST .../runtimes/refresh` 返回本机四个 Runtime 的安装、版本、登录、模型、订阅窗口（`windows`）和账号摘要。`runtimeUsage` 中 `checkedAt` 是本地探测时间；数字缺失时为 `null` 或不提供窗口。
- `POST /api/teams/:id/runtime-usage/refresh {runtime?, machineIds?}` 校验机器属于本团队，等待本地探测，返回 `{machines}`；空机器列表不刷新。不会发起模型对话。
- `GET .../runtime-usage/tokens` 的 `runtimes` / `byModel[].runtime` 保留真实运行时，旧数据默认 Pi。
- Agent 的 `runPresets` 为最多 8 项 `{id,runtime,provider,modelId,thinkingLevel}`；增删改通过现有 Agent POST/PATCH。任务 `assignment.plan/build` 支持 `{agentId,presetId?,thinkingLevel?}`，每轮重新解析，缺失/已删除预设回退默认；权限、记忆和技能保持 Agent 身份。
- `PATCH /api/builds/:id {pinnedMachineId}` 允许在轮次之间修改/清空机器固定值；运行中、排队中、历史 Build 和不可用机器会拒绝，不热替换正在运行的回合。
