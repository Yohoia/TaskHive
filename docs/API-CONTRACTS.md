# 原版前端 API 兼容契约

本文件依据已提取的 `todos/web-beautified/entry-1d22ce31f356e5dc91ba14d759c8d326.js`，下称 `entry`。行号属于该美化文件。它记录客户端实际读取的数据，不代表恢复了原版服务端实现。首次整理：2026-10-30。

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
| `GET /api/teams/:id/notifications` | `{unreadThreadIds:[]}` | 转成 Set |
| `GET /api/teams/:id/chief/threads` | `{threads:[]}` | 不能返回裸数组 |

Team 最小业务字段：`id,name,createdAt,plan,avatarStyle`；plan 原版只识别 `free` 或 `pro`，不要直接设置 `plan:"local"`，否则 `PLAN_LIMITS[plan]` 读取会报错。本地套餐应通过显式适配实现。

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

客户端接收的事件类型至少包括：`todo`、`todo_delete`、`build`、`member`、`member_delete`、`project`、`project_delete`、`machine`、`machine_delete`、`machine_presence`、`notification`、`chief_brief`、`reconnect`。实体更新用 `{type,doc,v,seq}`。删除字段因实体不同，如 `todoId`、`projectId`、`machineId`。不要用所有请求返回空对象的方式伪装契约完成。

## 3. 项目与 Todo

模块 715，entry:70413：

- `POST /api/projects`：本地空项目提交 `{provider:'platform',teamId,name}`；GitHub 提交 `{provider:'github',teamId,name,repoFullName,installationId,defaultBranch}`；外部 Git 提交 `{provider:'external',teamId,name,url,defaultBranch,username?,token?,sshKey?,knownHosts?}`。
- 创建返回**裸 Project 对象**，前端立即读取 `id`。
- `GET /api/projects/:id` 返回裸 Project；`PATCH` 接受如 `{name}`；`DELETE` 删除。
- Project 使用字段：`id,teamId,name,provider,createdAt,iconUrl,defaultBranch,repoFullName`，其余 Git 字段按功能按需提供。
- `GET /api/projects/:id/todos`、`GET /api/projects/:id/tags` 均返回裸数组（模块 1000，entry:116316）。
- `POST /api/projects/:id/todos` 提交 `{title,spec,tagIds?}`，返回裸 Todo，至少包含 `id,projectId,title,spec,seqNum,phase,createdAt,ownerId,tagIds`。
- `GET /api/todos/:id` 返回裸 Todo；详情读取 `buildHistory:[]`、`latestBuildId`、`assignment`、`hasChecklist`。
- `GET /api/todos/:id/checklist`：详情独立读取，需按 checklist 客户端结构实现；不可因为接口清单遗漏就跳过。
- `POST /api/todos/:id/close` 原版有延迟撤销交互（模块 1067）。
- `POST /api/projects/:id/builds` 返回 `{buildIds:[]}`，见下方“Todo 执行”。

原版 phases（模块 689，entry:66380）：`todo, queued, planning, confirm, plan_reviewing, building, review, implement_reviewing, done, failed, closed`。

### Todo 执行（阶段 4 里程碑 2，按原版契约）

端点与形状来自原版客户端（`entry` 行号）和恢复类型（`packages/types/src/index.ts`，下称 `types`）；服务端实现是本地编写的，不是恢复出来的云端代码。窄类型模块：`packages/types/src/build.ts`（行号逐条标注），Todo/Build 字段见 `packages/types/src/todo.ts`。实现：`src/server/taskRuns.ts`（流程）、`src/server/workspace.ts`（Git）。

| 请求 | 输入与结果 |
| --- | --- |
| `POST /api/projects/:p/builds`（模块 1163，entry:137535） | `{todoIds, assignment?, machineId?, withChecklist, withPlan \| reusePlan:true}` → `{buildIds}`，不含 `status`。每个 todo 一个 Build，设置 `latestBuildId` 并在 `buildHistory` 前插；阶段 `queued` → `planning`（withPlan）或 `building`（直接执行）。`reusePlan` 复制上一个 Build 的计划文档为新 Build 的 v1，直接停在 `confirm`；上一个 Build 无计划为 409 `plan_not_ready`。仓库未绑定 409 `repository_not_bound`；处于 `UNBUILDABLE_TODO_PHASES`（queued/忙碌/confirm）409 `todo_phase_conflict`；done/failed/review/todo/closed 为重新运行，旧 Build 只读保留 |
| `POST /api/builds/:b/steps`（模块 1164） | 立即返回 `{ok:true, runId}`，不含 `status`（模块 718 entry:70565 遇到 `status` 会轮询）。`{action:'confirm'}`（entry:208824）：仅 `confirm`，无计划 409 `plan_not_ready`，进入 `building`，会话写入系统消息 `{kind:'plan_confirmed'}`。`{action:'revision', side, feedback, clientMessageId?, origin?}`（entry:210244）：`side` 必须等于 `revisionSideForPhase(phase)`，否则 409 `todo_phase_conflict`；用户消息 id 为 `${buildId}:${clientMessageId}`，重复为 409 `duplicate_message`。`{action:'retry'}`（entry:210311）：仅 `failed` 且最后一轮失败，否则 409 `nothing_to_retry`/`todo_phase_conflict`；同一 Build、分支重跑该轮（merge 使用独立临时会话），系统消息 `{kind:'turn_retried'}`。`{action:'review',agentId,note?,thinkingLevel?,machineId?}`：在 confirm/review 发起独立审核，返回 `{ok:true,runId}`；详见下方独立审核契约 |
| `DELETE /api/builds/:b/steps[?runId=&discard=1]`（entry:137894） | 立即返回 `{ok:true}`；没有进行中的轮次 409 `no_active_run`，`runId` 不是当前轮次 409 `run_view_outdated`。被停止的轮次标 `cancelled`，消息 `stopReason:'cancelled'`、`cancelledBy{id,name,discarded?}`，todo 停在该轨道的关口（`restPhaseOf`：计划轨 `confirm`，执行轨 `review`）。普通生产轮不丢弃：已写文件作为一次 checkpoint 提交并生成变更版本；`discard=1`：工作树 `reset --hard` 回到本轮开始时的 checkpoint 并 `clean -fd`，不生成新版本。合并轮只保留或移除私有现场，原产物不变；审核轮忽略 discard |
| `POST /api/builds/:b/merge`（entry:137903） | 仅 `review`、有 `diffHash`、`merged !== true`，无冲突返回 `{ok:true, merged:true}`；有冲突返回 `{ok:true, merged:false, runId}` 并进入 building，见下方“合并（本地落地）” |
| `POST /api/todos/:id/{complete,reset,uncomplete,reopen,close}`（模块 1451 entry:177371–177536，模块 1612 entry:208855） | 返回裸 Todo。`complete`：拒绝 `isCompleteRejectedPhase`、queued 和进行中的轮次；记录 `prevPhase`，有未合并 diff 时系统消息 `todo_completed{unmerged:true, branch}`。`close`：拒绝 `isCloseRejectedPhase`。`uncomplete`（仅 done）/`reopen`（仅 closed）回到 `uncompleteTargetOf`（`prevPhase`，否则有 Build 为 review、无 Build 为 todo）。`reset`：仅 `isResettablePhase`，先停止进行中的轮次，删除该 todo 的全部 Build/消息/文档，回到 `todo` 且 `latestBuildId:null` |
| `GET /api/builds/:id` | 裸 Build（types:1962–2039）：`id, todoId, withPlan, withChecklist, prevPhase, triggerSource:'user', pinnedMachineId:null, planDocId, changesDocId, errorMessage, createdAt, prUrl:null, merged, diffHash, checkpointError, pendingRestore:null, historyEpoch:0, v`；无 `status`。本地附加字段：`worktreePath, branch, baseSha, headSha, repositoryPath, defaultBranch, mergedSha?, runs[]`（BuildRun types:4010：`id, phase, status, agent, createdAt, completedAt, durationMs, usage, errorMessage, stopReason, commitSha, cancelledBy`，另有本地 `startSha`、`prompt`） |
| `GET /api/documents/:id` | `{id, kind:'plan'\|'changes', content, version, buildId, createdAt, agentId, runId}`；changes 另有 `content:'', headSha, baseSha, diffHash, changesSummary{files[{path,additions,deletions}],additions,deletions}`（types:2049–2097）。本地附加 `todoId, teamId`。缺失 404 |
| `GET /api/documents/:id/versions`（entry:113636） | `{versions}`：同一 Build 同 kind 的文档，按 `version` 倒序 |
| `GET /api/documents/:id/diff[?against=:docId]`（模块 1423 entry:171713） | DiffResponse（types:2735–2765）`{isGit, files[{path, additions, deletions, patch, canExpand?, omitted?}], mergeBaseSha, headSha, unavailableReason?}`。changes：真实 `git diff -M -U3 baseSha headSha`（或 `against` 文档的 headSha），`patch` 为单文件 `diff --git` 段，可直接给 `packages/core/src/diff.ts parseDiff`；单文件超 500 KB 只留头部并标 `omitted:'too_large'`，总量超 2 MB 后标 `omitted:'budget', canExpand:true`；git 无法回答时 `unavailableReason:'unavailable'`。plan：必须带 `against`（同 Build 的另一版计划，entry:209362），用 `git diff --no-index` 比较 Markdown，`isGit:false`，路径 `plan.md` |
| `GET /api/documents/:id/diff/file?path=[&against=]`（entry:171734） | 单个全上下文 DiffFile（无 `canExpand`）；文件不在 diff 中 404 |

### 独立审核（review sink）

`POST /api/builds/:b/steps` 的 `review` 只在 confirm/review 且分别有 planDocId/changesDocId 时接受。agentId 必须是本团队 Agent；note 最多 800 字符；thinkingLevel 使用既有档位；machineId 可选本团队已登记的本机，离线、关闭接单或达到容量上限时明确拒绝。请求可带当前 planDocId 或 changesDocId，过期 409。再次启动或修改/删除/重绑运行中的任务与项目会被忙碌状态拒绝。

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

本地未提供：核对清单 `withChecklist:true`（501 `checklist_not_connected`）、PR、推送、回退 `/api/conversations/:id/restore` 与 `pendingRestore`、steer。删除或 reset 不删除 worktree/分支，清理入口尚未提供。worktree 是 Git 文件隔离，执行器以当前本机用户权限运行。

本地适配（非原版）：

| 请求 | 输入与结果 |
| --- | --- |
| `POST /api/projects/:id/repository` | `{localPath}`，必须为已有提交的本机 Git 根目录绝对路径；返回带 `localPath, provider:'local', defaultBranch`（当前检出分支）的 Project。原版没有本机路径项目。有 queued/planning/building 任务时 409 `run_active`；异步 Git 检查后在同一事务内复查 |

已移除的旧本地端点：`/api/todos/:id/{start,confirm,changes,revise-plan,stop}`、`GET /api/todos/:id/builds`、`GET /api/builds/:id/{diff,events}`。原版没有对应接口：Diff 从 changes 文档读取，工具日志在会话流中。


`/branches`、`/tree?ref=`、`/commits?ref=`、`/file?path=`、`/raw/:token/` 是独立真实 Git 能力；框架阶段未实现时应明确错误，不能提供虚假仓库内容。

## 4. Chief、会话

`GET /api/teams/:id/chief[?thread=:threadId]` 至少返回：

```json
{
  "chief": {"id":"chief-local","charter":"","agent":null,"machineId":null},
  "agentActor": null,
  "watches": [],
  "wakes": []
}
```

证据：模块 1392，entry:164472 直接迭代 watches/wakes、164519 直接读取 chief.id。`PATCH` 修改 chief 配置；绑定 agent 时提交 `agent:{agentId,thinkingLevel?}`。不存在 agent 可以真实为空，不应伪造模型或在线执行状态。

Chief threads（模块 1070，entry:120695）：

- `GET /chief/threads[?context=1]` → `{threads:[]}`。
- `POST /chief/threads` → `{thread:Thread}`。
- `PATCH /chief/threads/:id` 提交 `{title}`、`{briefSeenAt}`、`{waitingDoneAt}`，返回 `{thread:Thread}`。
- `DELETE /chief/threads/:id[?moveWatchesTo=]`。
- `GET /chief/threads/:id/watches` → `{todos:[]}`。
- Thread 字段：`id,teamId,title,createdAt,updatedAt,lastTurnAt,lastUserAt,activeRun,lastTurnFailed,historyEpoch`。新空会话 `title:null,lastTurnAt:null,activeRun:false`。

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
- 执行：本地服务端 fork `out/executor/index.js`（pi 运行时），见 VALIDATION.md。questionAnswer 已接入（见问答卡契约）；steer、附件尚未实现。

Chief 团队工具（阶段 4，2026-10-31）：

- 机制按原版 remote tools：步骤携带 `remoteTools: RemoteToolDef[]`（types:4265，只有元数据：`name,label,description,parameters`(JSON Schema),`replaySafe?`），执行器像 machine 的 makeRemoteTools（machine-dist.js:2972）把它们注册为 pi `customTools` 并加入工具白名单；每次调用经 fork IPC `tool_call{stepId,callId,name,params}` → `tool_result{callId,ok,text}` 回到服务端（原版为 `POST /api/machine/tool/[stepId] {name,params}` → `{text}`/`{error}`），成功与拒绝都作为工具文本交给模型。中止时执行器拒绝等待中的调用；服务端只在该步骤仍在运行时、用该步骤自己的处理器执行（步骤 id 决定团队，参数中的团队一律不信任）。实现：`src/server/chiefTools.ts`（工具定义、提示、分发）、`src/server/todos.ts`（与 UI 路由共用的建/改 todo），构建与生命周期复用 `taskRuns.ts` 的 `startBuilds/postBuildStep/cancelBuildStep/todoAction`，因而发布相同的 `todo`/`build` 团队事件。
- 原版服务端代码不可得。工具名与参数取自原版 MCP 工具表（与 Chief 能力对应，llms-full.txt「Complete MCP tool reference」）和 types 注释；描述、结果文字为重建。

| 工具 | 来源 | 本地行为 |
| --- | --- | --- |
| `projects` | 原名（MCP） | 本团队项目：projectId、`[名称](project:id)`、绑定的本机仓库、默认分支、未完成数 |
| `todos` | 原名（MCP） | 无 `id`：按项目分组列表，`projectId/phase[]/query/limit(≤500,默认50)/sort`，默认排除 done/closed；有 `id`：完整读取（阶段、负责人、Agent、最新 Build、全文 spec） |
| `agents` | 原名（MCP；`runPresets` 未提供） | Agent id、名称、模型、思考档位、描述；本团队登记的机器 ID、在线/接单状态与运行数量 |
| `conversation` | 原名（MCP） | 最新 Build：轮次与状态（含 `stopped by …`，cancellerNote types:3981）、计划 `[plan](doc:id)`、变更摘要、对话记录（每条≤2000 字、总量≤12000 字，保留最新）、进行中轮次（阶段、耗时、当前工具、最新文本）。原版的增量读取游标未实现 |
| `create_todo` | 原名 | `{projectId,title,spec?}`，建 backlog todo（不启动）；`createdBy`=Chief 的 Agent、`ownerId`=本地用户、`sourceBuildId`=Chief id；10 分钟内相同建立返回原 todo；每 24 小时 100 个（ACCOUNT_TODO_DAILY_CAP）、项目未完成 400 个（MAX_OPEN_TODOS_PER_PROJECT）。自动关注未实现 |
| `update_todo` | 原名 | `{id,title?,spec?,tagIds?}`，规则同 PATCH `/api/todos/:id` |
| `run_builds` | 原名 | `{items[≤20]{todoId,…选项}, …选项作批量默认, fromScratch?}`；`agentId` 可为 id 或唯一名称（去掉 `@`/`agent:`）；未指定时用 todo 自己的分配，否则继承项目中最近分配的 Agent，都没有时返回 `NOTHING STARTED` 与 Agent 名单。分组按 groupDispatchItems（types:2436），`withPlan` 缺省为 false（与 `!!item.withPlan` 一致）；failed 且满足 continuesInPlace（types:2452）时原地 retry。Build `triggerSource:'chief'`，首条消息 `triggerBy:'chief'`。`machineId` 传递给同一运行入口并按机器分组；`withChecklist`、`presetId` 如实拒绝，不启动 |
| `confirm_builds` | 原名 | `{todoIds}`，仅 owner；走 `POST /api/builds/:b/steps {action:'confirm'}`，系统消息 `plan_confirmed{name,actorId,agent,agentId}` 且 `triggerBy:'chief'` |
| `cancel_builds` | 原名 | `{todoIds, discard?}`（`discard` 依据 Canceller.discarded 注释重建），`cancelledBy{id,name,agent:true}`；queued 阶段（仅建工作树期间）拒绝 |
| `run_review` | 原名 | todoId、审核 agentId（ID/唯一精确名称）、可选 note/thinkingLevel；原入口启动独立审核和一次自动修订，按团队隔离，同一 Chief 轮次每 Todo 最多一次。不确认/合并/完成，也不假装已完成审核 |
| `message_todo` | 原名 | confirm/review/failed 时以 `origin:'chief'` 发起计划/执行修订；运行中插话与 `interrupt` 拒绝 |
| `complete_todos` / `close_todos` / `reopen_todos` | 原名 | 走 `/api/todos/:id/{complete,close,uncomplete|reopen}`，提示消息带 `agent/agentId` |

未提供（不注册，提示词中写明）：`merge_builds`、`schedules`/`schedule_todo`/`unschedule_todo`、`issues`/`pull_requests`/`workflow_runs`、密钥与连接工具、`machines`、`skills`、`watch_todos`/`set_wake`、`update_topic_brief`、建项目/Agent。

- Chief 提示（重建自 llms-full.txt「Chief」）：只编排不写代码；进度靠工具查询；用户要求才运行，自己的主意先用 ask_user 问答卡询问；`confirm_builds` 只在用户最新消息批准时调用；spec 四段式（原话引用、带来源的事实、带来源的约束、待定问题）；todo/项目用 `[#seq](todo:id)` / `[名称](project:id)` 标记引用；明确列出本地不可用的能力。
- `/messages` 的 `chips`（ChipRefs，types:3984）：按消息中的 `todo:`/`project:`/`skill:`/`doc:` 标记批量解析，只解析会话所属团队的实体；todos 附 `projectName`。前端：`components/todo/RefChip.tsx`（原版 ContentMarkdown 的 chip：todo 显示 TodoMention 图标+序号，项目显示项目徽标+名称，文档显示文档图标+标签），`components/chat/TurnTrailer.tsx`（TurnTrailer/ThinkingBlocks/TurnStatus：流式时转圈+耗时+tracePreview，展开为 `$ 工具 详情` 列表；结束为「完成 Ns」/「已被 X 停止」/截断提示）。悬停卡片未实现。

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

范围：不向独立审核或合并冲突临时轮开放 ask_user；这些轮次保留既有失败/人工审阅路径。Chief 转发卡片的跨会话直接代答、监控唤醒、问题通知和 restore 回卷未接入。平台只校验选择合法与轮次边界，不能保证真实模型提出问题的质量；测试模型为本机确定性端点。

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
| `PATCH /api/teams/:t/machines/:m` | name（1–100 字）、buildEnabled（布尔）、maxConcurrentTasks（1–100 或 null 不限）；只更新这些明确支持的设置，其余 400。关闭接单不终止已接受的轮次 |
| `GET /api/teams/:t/machines/:m/activity` | `{tasks}`，来自真实 queued/running Todo 与 Chief；不提供虚构历史或远程任务 |
| `DELETE /api/teams/:t/machines/:m` / `POST /api/machine/forget`（本地） | 有运行或准备任务时 409 machine_busy；否则移除登记、清空 Chief 机器选择，保留 Build、分支、文件、历史。发布 machine_delete{machineId,v,seq}；旧 token 不能激活新登记 |

登记与策略更新使用事务，machine 事件携带新 v/seq。准备、握手、运行数量和退出通过执行器状态订阅发布。存储中只保存登记、策略与加密 token；当前硬件、资源和在线状态是运行时采样。应用重开会连接已激活的登记，连接失败仍显示离线；不会续跑或自动批准之前的任务。没有登记时兼容既有本机执行；登记后默认选择也要经过团队、在线、接单和容量检查。失败为 machine_not_found（404）或 machine_offline / machine_build_disabled / machine_at_capacity（409），均在模型/新轮次写入前拒绝；异步工作树准备后启动轮次时再次检查。

Build.pinnedMachineId 保留显式选择；Build.machineId、BuildRun.machineId 和 Todo.machineId 记录实际机器。review 的机器可单独选择，并进入 reviewRequest 供重试使用；合并冲突轮使用 Build 机器；干净落地仍无需模型或机器启动。Chief 保存选择并在每轮开始检查，run_builds 按 machineId 分组；agents 返回真实可用机器。启动/审核/Chief 使用已有机器选择器，离线或关闭接单的机器不能点选。设备登记不设置 shellEnabled/computerUseEnabled，也不接云端机器、SSH、设备码认证、CLI 常驻服务或外部 Agent 运行时。

## 5. 资源页面

| 接口 | 响应形状 / 读取字段 | 证据 |
|---|---|---|
| `GET /api/teams/:id/providers` | `{providers:[],presets:[]}` | 模块 1567，entry:198543 |
| `GET /api/teams/:id/models` | `{models:[]}` | entry:198544 |
| `GET /api/teams/:id/machines` | 裸数组 | 模块 1076，entry:121611 |
| `GET /api/teams/:id/machines/:machineId/activity` | `{tasks:[]}` | entry:196256 |
| `GET /api/teams/:id/mcp-servers` | 裸数组 | entry:194635 |
| `GET /api/teams/:id/secrets` | 裸数组 | entry:199646 |
| `GET /api/skills?teamId=:id` | 裸数组 | entry:202305 |
| `GET /api/teams/:id/skills/:skillId` | 裸 Skill 对象 | entry:200269 |
| `GET /api/schedules?team=:id` | 裸数组 | entry:204286 |
| `GET /api/teams/:id/agents/memory-counts` | 对象，id → count，按消费位置继续核对 | entry:191695 |
| `GET /api/teams/:id/agents/:agentId` | 裸 Agent actor 对象 | entry:191706 |
| `GET /api/teams/:id/agents/:agentId/tasks` | 裸数组 | entry:191831 |
| `GET /api/teams/:id/agents/:agentId/memories` | 独立记忆列表契约，待功能实现细化 | entry:165730 |

创建 Agent：`POST /api/teams/:id/agents`，提交 `{displayName,provider,modelId,thinkingLevel,runtime?}`，返回至少 `{id}`。Agent actor 字段包括 `id,type:'agent',displayName,description,runtime,provider,modelId,thinkingLevel,avatarUrl,skills,mcpServers,secrets,locked`。更新 `PATCH` 同一实体路由，`DELETE` 删除后重新载入成员。

Provider 创建：`POST /providers`，内置 API key 提交 `{kind:'builtin_api_key',providerId,apiKey,verify:boolean}`；自定义提交 `{kind:'custom',providerId,label,baseUrl,api,authHeader?,models,apiKey?,verify}`（模块 1122、1124，entry:128238、128752）。模型读取 `provider,modelId,label,contextWindow`。本地服务端不要把 API key 回传到前端。

Secret 创建：`POST /secrets` 提交 `{name,description,value,projectId?}`；更新 `PATCH /secrets/:id` 提交 `{description,value?}`；列表无需返回明文 value（entry:199949）。

Skill 上传：multipart `POST /api/skills` 或 `PUT /api/teams/:id/skills/:skillId`，字段 `teamId,name,description,file`（多个 file，文件名保留相对路径）。证据 entry:201690。Skill 列表渲染直接读取 `files.map(...)`，实体需要 `files:[]`；每项至少 `name`，另有 `name,description,id,updatedAt`。

Schedule 创建：`POST /api/schedules` 提交 `{todoId,...preset,tz,machineId,agent}`；更新 `PATCH /api/schedules/:id` 提交不含 todoId 的同类配置。列表实体读取 `id,todoId,projectId,kind,tz,nextRunAt,lastFiredAt,lastOutcome,machineId,agent`，嵌入 `todo:{id,title,seqNum,phase,ownerId,projectName}`。证据 entry:121123、204133。

## 6. 设置与用量

- `/api/user/me` PATCH 接受 `{name}`、`{pinnedProjectIds}`，以及通知设置字段；成功后原版保存/刷新本地 session。
- `POST /api/teams` 提交 `{name}`，返回裸 Team（entry:206972）。
- `PATCH /api/teams/:id` 接受 `{name}`、`{avatarStyle}`（entry:207159）。
- `/api/teams/:id/plan` 返回对象；`limits` 为原版套餐字段集合。原版 free/pro 分支较多，本地版需集中变更，不能仅伪造一个未定义套餐名字。
- `/api/teams/:id/runtime-usage/tokens?...` 返回 `{runtimes:[],days:[],week:Range,days30:Range,year:Range}`；区间键已对齐模块 1588 的 tabs。Range 读取 `from,to,runs,calls,total,byModel`，其中 `byModel:[]`，total 需有 `inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,costUsd`；返回 null 会一直显示骨架，不算页面成功加载（entry:203133）。
- `GET /api/user/api-keys`、`GET /api/user/mcp-tools` 均返回裸数组（entry:204734）；前者实体读取 `id,name,prefix,mcpTools,gitScopes`，后者工具读取 `name` 等说明字段。`PATCH /api/user/api-keys/:id` 接受 `{mcpTools?:string[],gitScopes?:string[]}`；同路径 DELETE 吊销。`/api/push` 为通知设置子页依赖。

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

本清单静态读取了启动、资源、创建与设置消费点。没有运行原版远端服务，也没有原版数据库 schema。动态实体的完整字段、执行 SSE 事件、Git 返回结构、MCP 协议与 admin 数据仍须随阶段实现继续核实。所有“待实现”接口应提供明确非成功错误，禁止靠空对象制造成功结果。
