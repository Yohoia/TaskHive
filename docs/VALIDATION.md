# TaskHive 当前验证记录

更新日期：2026-10-31（阶段 4 已接通独立 AI 审核、自动修订、合并冲突解决、本地机器登记与问答卡）。43 个路由均能渲染且无错误边界页。“能渲染”不等于完整复刻；以本文件的当前边界和实际验收范围为准。

## 阶段 4：执行中途插话与测试套件修复（2026-11-01）

插话（steer）按原版 `/api/conversations/:id/steer`（entry 模块 1461）实现：运行中的消息进入队列，经执行器在当前工具调用结束后送入同一轮 pi 会话，按创建顺序送达；未送达可撤回，已送达撤回返回 410；带 `interrupt:true` 只中断正在运行的 bash 命令，不中止本轮；每个对话最多 20 条待送达；本轮结束或被停止时，未送达的消息标记为 `held`（原因 `turn_ended`/`run_cancelled`）并保留在托盘，不会丢失。

本轮排查修复：

- `npm test` 在整套运行时卡住十余分钟、6 项失败。根因是 `tests/integration/steering.test.mjs` 本身：等待运行中命令时返回布尔值而非运行记录（后续 runId 断言全部失败）；关闭事件流时对已加锁的 body 调用 `cancel()` 失败，读循环一直等服务端心跳，断言失败后测试进程无法退出，拖住同时运行的其他文件；期望 410 的请求用了只接受 2xx 的辅助函数；Chief 部分按 2 条上限断言，而服务端上限为 20，且 pi 会在下一次模型请求时取走插话，纯文本轮次中队列攒不满。Chief 部分改为验证停止后每条消息要么已送达、要么为 held。
- 服务端缺陷：一轮结束后先等临时检出（审核/合并的私有工作树）清理完才释放运行位，期间 Build 已显示结束，但立即发起下一次审核会得到 409 `run_active`。改为结果持久化后立即释放运行位，清理仍在 `settling` 中完成，关闭应用时照常等待。审核检出按轮次独立目录，不会冲突。
- 删除服务端与测试中残留的调试输出。
- 原版文案表：此前向 `lib/locales/*.json` 加入的 3 条 `chat.steer_*` 自写文案移至 `lib/i18n-local.ts`，四份原版文案表恢复为与提取结果逐字一致（SHA-256 与 DESKTOP.md 一致）。

验证：根与 renderer 类型检查、生产构建通过；`npm test` 22/22，连续 3 次整套运行均通过，每次约 8 秒；`tests/e2e/smoke-task.cjs` 通过（本机登记、任务/审核/冲突、问答卡、Chief 卡片、接单开关、移除与重新登记）；43/43 路由检查通过。未调用真实厂商。

## 阶段 4：问答卡（2026-10-31）

已完成任务计划/执行与 Chief 的 ask_user 问答卡：1–3 题、单选/多选、可选说明与其他自填；提问结束本轮，用户回答开启下一轮。只提问不创建计划，回答后仍需原有计划确认/变更审阅。已回答即时收起，可展开查看只读选择；问题与已提交答案持久化。

- 服务端按步骤作用域创建 immutable question 文档，补齐模型漏写的引用；答案由服务端根据原问题重建，不信任客户端的 Q/A 文本。题数、选项、重复标签、单选/多选和自填内容均校验；回答记录与下一轮接受在同一事务内。模型或机器不满足时保留未答状态，重复/跨会话/旧 Build/撤回卡片拒绝。
- Chief 可撤回本主题未回答卡片，原文保留并显示原因。重启修复缺失的卡片引用，不自动生成计划或回复。被中断的规划按卡片自己的计划轨继续，避免意外变为可写执行轮。
- 原文案表、pi SDK、remote tools、对话流、SQLite 与 Git 都直接复用；未新增运行依赖。独立审核/合并冲突轮、跨主题代答、问答通知与 restore 回卷不在本轮。

验证：根与 renderer 类型检查、生产构建通过；npm test 21/21。新增 tests/integration/questions.test.mjs，真实 pi + IPC + HTTP + SQLite + Git，覆盖问答停轮、首轮无计划/禁止确认、模型遗漏引用兜底、同一批次后续 write 被阻止、单选/多选/自填、非法答案、接受前机器失效、并发重复提交仅一轮、服务端规范化、计划/代码继续、重启、旧 Build、Chief 回答/撤回/跨主题与跨团队拒绝、缺失消息引用恢复与主题删除清理。

Electron 完整任务流程通过：真实选择选项、自填、提交、已回答折叠/展开只读、刷新后记录保留、生成计划，页内跳转保留未提交草稿；Chief 同样能回答并继续。机器、计划、审核、合并冲突等原有桌面验收继续通过，零 console error。43/43 路由渲染检查通过，零错误边界和 API 请求失败。截图 docs/screenshots/phase4-question-card.png。未调用真实厂商；测试模型只控制回复，执行器、工具、文件和界面交互真实运行。

阶段 4 剩余：执行中途插话（已于上节完成）。

## 阶段 4：本地机器登记（2026-10-31）

已完成本机登记到单一团队、稳定设备身份、名称修改、真实 fork 在线状态/错误/运行数量、硬件采样、活动任务、接单开关、移除/重新登记与重启连接。列表与详情使用真实数据；桌面 getState/onState、任务启动、独立审核、Chief 选择和 Chief run_builds 都已接到同一机器检查。

- 在线需执行器真实 IPC ready，不能靠保存一条机器记录冒充。没有登记时保留原本机工作流；登记后即使自动选择也检查团队、在线、接单与容量。不提供队列，容量超限明确拒绝。接单关闭让当前轮次完成，但阻止新轮次与审核自动修订。
- 移除/忘记在 queued/运行期间返回 machine_busy；空闲时清空登记与 Chief 选择，保留任务文件、分支和历史。重新登记生成新 machineId，deviceId 保持稳定，旧凭据失效。凭据加密存储、列表和状态不返回凭据。
- 退出沿用原执行器的中止与工具清理；再次启动只恢复机器连接，不续跑失败任务。执行器崩溃转离线，需启动后再继续操作。CPU/内存/磁盘来自本机采样，未知不填假数。

验证：根与 renderer 类型检查、生产构建通过；`npm test` 20/20。新增 tests/integration/machines.test.mjs：真实 pi/Git/SQLite/HTTP/IPC，覆盖未登记、错误设备与跨源拒绝、登记幂等、凭据加密/失效、启动失败、真实握手、团队隔离、改名/策略验证、容量（含 Chief 占用）、任务与审核机器记录、真实执行器 SIGKILL 后离线与失败记录、重启连接、移除保留产物。原有未登记任务/审核/合并集成测试继续通过。并行负载下曾有旧的仓库重绑测试在固定约 2 秒等待处失败；给 Git 包装器注入 3 秒延迟可稳定复现，同条件下修复后通过。现等待真实同步标记（10 秒截止）并在清理前收回绑定请求，避免超时后遗留请求；临时注入已移除，仓库重绑仍按原接口和 409 断言验证。另修正旧审核测试的等待条件：它曾在读取 Build 后、读取 Todo 前遇到自动修订完成，拿旧 Build 快照断言新版文档；现在需该快照内所有轮次结束才继续，保留原产物断言。

Electron 完整验收通过：机器页添加本机、桥接状态为 running、改名、启动弹窗显式选择机器、计划/执行/审核/合并正常；审核流式期间机器页显示运行 1 个轮次与对应任务；切回任务可停止并继续审核；接单开关保存、移除与重新登记成功。43/43 路由检查通过，零错误边界、renderer console error 或 API 请求失败。截图 docs/screenshots/phase4-local-machine.png。未调用真实厂商；模型端点本地可控，工具与桌面操作真实执行。

边界：仅管理当前应用数据目录下的这台电脑；没有云机器、网络注册、外部 tds 常驻守护、SSH/远程 shell 或桌面控制。未改原版 ~/.tds；takeOver 仅启动当前应用内执行器，不停止外部守护。硬件采样目前只在 macOS 验证，正式安装包和跨平台行为仍未验收。

## 阶段 4：合并时自动解决冲突（2026-10-31）

已完成：无冲突直接合并；真冲突交给原执行 Agent，在私有工作树解决。服务端依据 Git 索引、冲突标记和提交关系判定成功，更新任务分支与新版 changes 文档，返回 review。默认分支仍保持原样，用户查看新的 Diff 并再次确认后才合并、完成。

- 失败可 retry；取消默认保留私有现场，丢弃只移除本次私有工作树，不影响原任务文件。锚点不再匹配时保留旧现场、另建检出。成功清理临时资源。
- 处理中目标分支前进会在下次确认重新预检；默认分支未提交改动仍阻止落地。持久化预检预约与候选提交，覆盖 Git 与 SQLite 之间中断的恢复；中断保留失败记录，不把原任务分支或默认分支伪装成成功。
- UI 显示“正在解决合并冲突”，结束明确提示检查新 Diff 后再次确认；合并返回异步 runId 时不再提示“合并后自动完成”。

验证：根与 renderer 类型检查、生产构建通过；`npm test` 19/19。新增 `tests/integration/merge-resolution.test.mjs`，真实 Git + pi + SQLite + API，覆盖成功与第二次确认、过期文档拒绝、虚假 clean 声明、已暂存或自行提交但保留冲突标记、文件已写但索引未解决、模型失败重试、停止保留/丢弃、有效现场复用、目标中途前进、关闭重启及候选提交/数据库登记间隙恢复。原任务集成测试同步改为验证异步冲突轮次。Electron 完整任务流程通过：界面真实触发冲突、观察流式状态、确认新版 Diff 和人工关口、再次确认后合并；零 console error。43/43 路由渲染通过，零错误边界、console error 与 API 请求失败。截图 `docs/screenshots/phase4-merge-resolution.png`。

范围：模型使用确定性本机测试端点，未调用真实厂商；文件、Git、pi 工具、IPC、SSE、数据库和桌面 UI 均真实执行。补查发现过模型自行提交后以 HEAD 为基准漏检冲突标记的问题，已改为与固定目标 SHA 比较并补充回归用例，旧实现用例失败。未声称真实模型能正确理解任意冲突的业务意图；Git 校验只证明结构可合并，仍保留人工审核。当时尚未接通推送、Chief 的 merge 工具或机器选择；本机选择已在上节补齐。

## 阶段 4：独立 AI 审核（2026-10-31）

已接通任务页与 Chief 的 AI 审核，沿用原版接口和对话结构（本地原文 `../todos/web-remote/llms-full.txt` 的 AI review 章节及 types:1365、3525、4002）：

- 在 confirm 审核计划，在 review 审核代码；选择审核 Agent 和可选附言（800 字符），接口可带本轮思考档位。开始时校验本团队 Agent、模型、产物身份和后续生产 Agent 配置；无产物、错误阶段、过期版本、跨团队审核者或指定不存在的机器均明确拒绝。
- 审核轮次是 `plan_review` / `implement_review`，Todo 进入 `plan_reviewing` / `implement_reviewing`。服务端为被审核文档固定的 commit 创建独立 detached worktree，用只读 read/grep/find/ls 工具和全新、不持久化的 pi 会话。上下文包含任务、文档/真实 Diff 和当前任务对话。审核者不获得 Chief 团队工具，不编辑文件、不确认、不合并。轮次结束/停止清理临时检出和上下文文件。
- 审核意见以审核者身份进入原任务对话；成功后自动交给原规划/执行 Agent 跑一次对应 revision，随后停回 confirm/review。审核成功不表示任务已被批准或完成。不会自动连续审核；Chief 同一轮会话对同一 Todo 最多请求一次，新的轮次需用户继续要求。
- 模型报错、空输出、输出截断或准备失败不触发自动修订，停回原人工关口，并保存失败轮次/错误供重试。停止保留部分意见，不触发修订，也不丢弃生产工作树的修改。retry 对失败的审核重新请求同一审核者。审核中重启标记该轮失败、恢复人工关口、清理遗留的审核检出，不把生产分支做 checkpoint；reset 不会被迟到的审核结果重新创建 Build。
- 前端保留原版审核选择器，补齐审核中身份/状态、附言展开、审核消息标记和关口上的失败审核重试。停止审核时不显示“丢弃本轮修改”。Chief 新增原名 `run_review`，按 ID 或唯一精确名称找审核者，复用同一执行入口与团队权限检查。

验证：根和 renderer 类型检查、生产构建通过；`npm test` 18/18。新增 `tests/integration/reviews.test.mjs`，真实 fork pi + 临时 Git + 确定性本地模型：确认只读工具、临时会话无前文、读取固定产物上下文、独立检出、原目录与生产分支未被审核修改、意见入库、两条轨道自动修订、取消、报错重试、重启、重置与资源清理；扩展 Chief 工具测试实际请求 `run_review` 并检查审核与修订成功。43/43 页面渲染、API 与截图检查通过。桌面完整流程通过实际选择独立审核者、生成意见、自动修改、最终合并。补充桌面检查已通过：流式中显示独立审核者身份和“AI 审核进行中”，停止对话框不显示丢弃修改选项，取消后生产文件保持原值，再次审核后正常修订并合并；附言可展开查看。截图 `docs/screenshots/phase4-ai-review-live.png`。

范围：未调用真实厂商，测试模型只控制回答，Git/文件/执行器/IPC/SSE/数据库/UI 均为真实实现。当前审核只开放读取工具，尚不支持原版“审核者执行测试命令”的增强能力；Diff 的省略项会明确提供给审核者，不能把有省略的审核声称为覆盖全部文件。未实现生产 Agent 自身调用 run_review、Chief 关注/定时唤醒；审核的本机选择已在上节补齐。这些边界不以工具返回成功掩盖。

阶段 4 其余主要工作：执行中途插话。

## Chief 团队工具（2026-10-31）

Chief 现在可以通过服务端工具读写本团队的工作区，机制按原版 remote tools：工具定义随步骤下发，执行器注册为 pi 自定义工具，每次调用经 IPC 回到服务端执行（详见 API-CONTRACTS.md §4）。已接入：`projects`、`todos`、`agents`、`conversation`、`create_todo`、`update_todo`、`run_builds`、`confirm_builds`、`cancel_builds`、`message_todo`、`complete_todos`、`close_todos`、`reopen_todos`。工具名和参数来自原版 MCP 工具表与 types 注释，描述与结果文字为重建。业务规则复用 UI 路由的函数（建/改 todo 抽到 `src/server/todos.ts`），所以团队流事件与界面操作一致。

验证：

- `tests/integration/chief-tools.test.mjs`：真实 Chief 轮次（fork 执行器 + pi），确定性本地假端点按脚本发出工具调用，Build 轮次用 `task-model.mjs` 和临时 Git 仓库。断言：工具以原名进入模型请求，Chief 没有编码工具；`projects` 结果带项目标记，`/messages` 解析出项目 chip；`create_todo` 持久化、团队流有 `todo` 事件、`createdBy`/`sourceBuildId` 为 Chief，重复建立返回原 todo；`run_builds` 按 `@名称` 找到 Agent，Build `triggerSource:'chief'`，首条消息 `triggerBy:'chief'`，团队流有该 Build；`confirm_builds` 写入 `plan_confirmed{…agent,agentId}` 并进入 review；`conversation` 读回计划、轮次与记录；`complete_todos` 完成；`withChecklist:true` 返回 `NOTHING STARTED` 且不新建 Build；`cancel_builds` 停止规划轮，`cancelledBy{agent:true}`，todo 停在 confirm；另一团队的 todo 读、关、改都返回“不在本团队”且数据不变，回复里指向它的标记不会解析成 chip。
- 前端：一次性 Electron 脚本（未入库，临时数据目录、本地假端点）经真实界面跑一轮 Chief 工具调用：流式时显示转圈、耗时和 tracePreview，展开为 `$ projects` / `$ create_todo …` 列表；结束后回复中的 todo 和项目标记显示为 chip，并显示「完成 1s」；零 console error。截图：`docs/screenshots/phase4-chief-tools-{live,blocks,chips}.png`。
- `npm run typecheck`、`npm run typecheck:renderer`、`node scripts/build.mjs`、`npm test` 17/17、`tests/e2e/smoke-task.cjs`、`tests/e2e/smoke-routes.cjs` 43/43 均通过。一次 `npm test` 运行中出现过 1 项失败，未保存输出；之后连续 15 次（含并行加压）未能复现，已把新测试中对团队流事件的断言改为等待。

边界：未调用真实厂商；模型行为由测试端点决定，真实模型是否遵守提示中的“先问再运行”等规则未验证。独立审核与 run_review 后续接通（见上）。未实现：合并工具、定时、GitHub、密钥/连接、机器选择、关注与定时唤醒、问答卡、主题简报、增量读取游标、运行中插话、chip 悬停卡片。

## 里程碑 2 代码审查修复（2026-10-31）

针对审查发现的 3 项问题已修复：

- P1 历史视图误确认/误完成：任务动作携带并校验实际查看的 `buildId`，确认/修改计划另校验 `planDocId`，完成/继续修改另校验最新 `runId`。历史 Build 不显示当前运行操作，旧 Diff 快照禁止完成和继续修改，计划文档未加载完成时禁止确认。另一个窗口已更新计划或结果时，旧请求返回 409 `run_view_outdated`，不会操作未查看的最新结果。
- P1 退出后终端继续写文件：SIGTERM/SIGINT/SIGHUP 与 IPC disconnect 统一调用会话 abort，等待 pi 清理 detached bash 进程组及准备中的任务后退出。父进程的关闭方法改为可等待，退出后再关闭 SQLite 并允许下次启动恢复 Diff；服务关闭期间拒绝新请求。
- P2 仓库重绑竞争：异步检查仓库后，在同一事务内重新检查是否存在 queued/planning/building 任务并写入绑定，期间启动的任务会使重绑返回 409。

回归测试先在旧实现上实际失败，再在修复后通过：

- `tests/integration/executor-shutdown.test.mjs` 两项：真实 pi + 本地模型启动 `sleep 2` 后写文件的 bash 工具；分别发送 SIGTERM、断开 IPC，等待执行器退出，再确认延迟写入没有发生。旧实现两项均产生了退出后的文件写入，修复后均通过。
- `tests/integration/binding-race.test.mjs`：两个临时 Git 仓库、真实 HTTP 绑定/启动请求。测试专用 Git 包装器让 B 仓库检查等待真正的 start 接口写入 queued 后再继续，固定并发时序；旧实现返回 200，修复后返回 409 且绑定仍为 A。未用手工修改任务状态代替启动。此包装器用 POSIX shell，当前在 macOS 验证，Windows 跳过。
- `tests/integration/tasks.test.mjs`：拒绝缺少身份、历史 Build、旧 Plan 文档和旧执行轮次的动作；修订计划后旧窗口请求被拒绝；真实 bash 执行期间关闭服务、重开存储并恢复 Diff，确认终端没有继续写文件。
- `tests/e2e/smoke-task.cjs`：旧界面在旧快照仍可完成这一断言上失败；修复后完整流程通过。新增第二次 Build，在旧历史记录中确认/完成按钮均不存在，切回最新 Build 后正常操作；旧快照下完成按钮禁用。

最终检查：根与 renderer 类型检查、生产构建、`npm test` 16 项、Electron 任务完整流程均通过。43 个页面均正常渲染，零 renderer console error、零 API 请求失败；首次全路由检查的最后 10 张截图因 Electron `UnknownVizError` 未取得，随后用软件渲染模式定向补查 10/10 通过，截图均取得。默认全路由清单保持 43 项，测试脚本增加可选的定向筛选与截图唤醒参数。未调用真实厂商、未修改用户仓库或模型配置；测试均使用临时数据和本地测试模型。实际覆盖正常退出信号与父进程断开，不把 OS 强制 SIGKILL 的不可拦截行为声称为已验证。

## 阶段 4 里程碑 2 对齐原版（2026-10-31）

里程碑 2 原先使用自定义接口与自写文案，本轮按原版契约重做（API-CONTRACTS.md §3）：

- 服务端：`POST /api/projects/:p/builds` → `{buildIds}`；`POST /api/builds/:b/steps` 的 `confirm` / `revision{side}` / `retry`（此时 review 尚未接通，后续见独立 AI 审核一节）；`DELETE /api/builds/:b/steps[?discard=1]`；`POST /api/builds/:b/merge`；`/api/todos/:id/{complete,reset,uncomplete,reopen,close}`；Build 与 Document 按原版字段，`/api/documents/:id/{versions,diff,diff/file}` 返回原版 DiffResponse；计划轮消息以 `[plan](doc:id)` 结尾；`build` 团队事件带递增 `v`/`seq`。旧的 `/api/todos/:id/start|confirm|changes|revise-plan|stop` 与 `/api/builds/:id/diff|events` 已删除。
- 合并（本地落地）：只合并被审阅的变更版本；快进或 `git merge-tree` 生成合并提交；冲突、默认分支在用户目录有未提交改动、用户 HEAD 已移动时拒绝（409）且不改动任何工作树。此为早期验收记录；合并轮自动解决冲突已在上节补齐。
- 前端：任务详情按原版模块 1612/1614/1615/1624 重做（主按钮状态机、执行对话、产物面板 计划/变更与版本对比、启动面板、停止含丢弃、完成含合并、运行历史、AI 审核控件），文档页与 Diff 预览按 1422/1414，看板卡片操作按 1449，全部使用原版文案；`components/todo/TodoExecution.tsx`、`ExecutionDiff.tsx` 及自写 `execution_*` 文案已删除。
- 验证：`npm test` 16/16；`tests/e2e/smoke-task.cjs`（真实 Electron + pi + 临时 Git 仓库）通过：绑定 → 先做规划 → 计划卡片/面板 → 修订并对比版本 → 文档页 → 确认 → 变更 Diff → 请求修改 → 当时的 AI 审核未接通提示 → 运行历史 → 完成并合并 → 重跑并查看过往运行；`test:routes` 43/43；桌面壳冒烟与 Chief 对话交互脚本通过。模型仍为本地确定性测试端点，尚未用真实厂商验证。
- 已知未做：问答卡/确认卡（`/decision`）、steer、版本恢复、验证清单（开启返回 501）、Diff 搜索与高亮、启动面板的思考档位/预设/机器选择、worktree 清理入口。

## 阶段 4 里程碑 2：单个 Todo 真实执行闭环（2026-10-31，接口已于上节对齐原版）

已实现：本机 Git 根目录绑定、每次 start 的独立 worktree/分支、规划与执行 Agent 选择、只读规划和计划文档、显式确认后运行 pi 编码工具、会话流/工具日志、真实 Git Diff 与每步快照、继续修改、停止、失败后新建一次运行、标记完成。Todo/Build/消息/文档/用量写入 SQLite，任务阶段经团队 SSE 更新。实现与接口分别见 `src/server/{taskRuns,workspace}.ts`、API-CONTRACTS.md §3。

初次里程碑验收（修复后的复验见上）：

- `npm run typecheck`、`npm run typecheck:renderer`、`npm run build` 均通过。
- `npm test`：13 项全部通过。新增 `tests/integration/tasks.test.mjs`：启动真实 pi 子进程与临时 Git 仓库，模型使用本机确定性 OpenAI 兼容测试端点。实际调用 read/edit/write/bash，检查只读计划工具、确认前不写文件、确认后写入、已跟踪及未跟踪文件 Diff、继续修改和前次 Diff 快照、文档/消息/用量、重复启动/确认与错误阶段 409、运行中删除拒绝、模型 400 后失败状态、规划及执行中停止并保留部分回复和文件、原目录未提交内容/HEAD 不变。
- 中断恢复验证：在真实执行器已写文件但还在流式输出时停止子进程、关闭并重开 SQLite，再运行与生产启动相同的恢复函数；断言步骤和任务标记失败、实际文件与 Diff 被恢复，随后能创建新工作树重新规划。不是把中断任务自动标为成功，也不自动续跑。
- `tests/e2e/smoke-task.cjs`：真实 Electron + 生产 Expo 页面 + Next API + fork pi，界面完成「输入路径绑定仓库 → 生成计划 → 打开计划文档 → 确认执行 → 查看真实 Diff/独立 Diff 页面 → 工具日志 → 填写修改意见 → 查看旧快照并返回新 Diff → 完成」。无 renderer console error，实际核对工作树文件和原仓库不变。可重复运行 `npm run test:task`。截图：`docs/screenshots/phase4-milestone2-task.png`。
- `tests/e2e/smoke-routes.cjs`：43/43 页面 OK，零 console error、零 API ≥400；文档路由使用明确的持久化测试文档。桌面壳冒烟验证桥接存在、标题栏 inset 44px、首页和四列看板渲染、正常退出。

验收没有调用真实厂商：当前默认桌面数据中的 provider 和 Agent 数量均为 0（只读取计数，未改写用户配置）。本地测试端点仅控制模型回复，Git、pi 会话、工具、文件、IPC、SSE、数据库与界面为真实实现。真实厂商的认证、配额和网关兼容性需用户配置后验证，不能把上述测试声称为厂商连通验收。

使用流程：先在「模型服务」和 Agent 设置中配置可用模型；在项目设置绑定已有至少一条提交的本机 Git 根目录；创建 Todo 并选执行 Agent（规划默认复用执行 Agent）；打开任务详情点「生成计划」，阅读后点「确认计划并执行」；检查 Diff 后继续修改或标记完成。完成保留分支与工作树，没有合并/推送。Git worktree 提供文件隔离；编码工具仍按当前本机用户权限运行。

当前范围：每个 Todo 手工启动且需计划确认。首轮失败可新建一次运行，先前工作树与历史保留。Chief 团队工具、机器登记、批量排队、自动重试、合并/推送、远程仓库导入、完整仓库文件浏览、MCP/技能注入和定时执行不在本里程碑。删除任务不会清理保留的 worktree/分支；后续再提供明确的清理入口。计划和变更文档为真实产物，问答卡尚未实现。

## 历史验证：审查修复轮

- `npm run typecheck`、`npm run typecheck:renderer`：通过。
- `npm run build`：通过（esbuild main/preload/server、`expo export` 到 `out/renderer`、`next build`）。
- `npm run test`：11 项通过。新增覆盖：看板含 7 天内已完成任务、按标题/#编号搜索、标签改名/删除并从任务移除、close/reopen/uncomplete 阶段校验（409 `todo_phase_conflict`）、删除技能后 Agent 仍可保存、服务商 ID 格式/重复/模型必填、kind/providerId 不可改、模型目录按 pi 规则给出 `supportedThinkingLevels`、MCP 凭据按键合并、todo `ownerId` 校验等。
- `npm run test:routes`：43/43 OK，无 console error、无 `/api/` ≥400；`/account`、`/api-keys` 重定向到 `/settings?tab=…`，`/chat`、`/inbox` 重定向到 `/`，`/resources/mcp-servers` 重定向到 `/resources/connections`（均按原版模块）。
- `test:e2e`（`TASKHIVE_USER_DATA`/`TASKHIVE_PORT` 指向临时目录与 4394 端口，避开常驻开发实例的单实例锁）：桥接存在、标题栏 inset 44px、工作台渲染原版落地页与四列看板、machine 为 idle。
- 交互抽查（临时 Electron 脚本，未入库）：无项目时按 N 打开新建任务弹窗且不再循环请求 `/api/projects`；新主题首次发送只创建一个主题并显示本地“执行运行时尚未接通”提示；`tds.locale=en` 后界面使用原版英文文案；`tds-theme=dark` 生效为 `.dark`；新建任务经 SSE 实时出现在看板。
- SSE 重连（临时 node 脚本）：超时断流后 300ms 重连并合成 `reconnect`；重复 seq 丢弃，跳号触发重新同步。

## 阶段 4 里程碑 1：Chief 对话接通真实模型（2026-10-31）

- 架构：本地服务端（`src/server/runs.ts`）按原版云端服务器的角色组装一步（Agent 的模型、团队服务商配置及仅本步解密的 Key、提示、工具），fork 本地执行器 `out/executor/index.js`；执行器以原版 machine 的方式内嵌 pi（`@earendil-works/pi-coding-agent@1.0.0`），经 IPC 回传帧与结果。pi 目录指向数据目录下 `pi/`，`PI_OFFLINE`/`PI_SKIP_VERSION_CHECK`/`PI_TELEMETRY=0`，Key 不落盘；`~/.pi` 未被写入（已核对）。
- 契约：发送、停止、消息列表、会话流事件、线程标题/状态更新均按原版形状（见 API-CONTRACTS.md §4）。会话按线程持久化 pi session，第二轮会带上前文。用量按调用写入，`/runtime-usage/tokens` 返回真实合计与按模型分布。
- 前端：`lib/conversation.ts` 订阅会话流（流式文本、工具/阶段/重试提示、乐观用户消息、停止）；ChatView 按原版改为红色 StopIcon + `rounded-lg` 发送按钮，助手回复用 Markdown 渲染，出错/被截断/已停止按原版文案标注。
- 验证：`npm test` 12 项通过，其中 `tests/integration/runs.test.mjs` 用本地假 OpenAI 兼容端点跑真实 pi：断言 Bearer 头与模型 ID、`step_start→delta→state` 顺序、消息持久化与线程标题、用量、停止后保留部分回复并标记 `cancelled`。Electron 内临时脚本（未入库）经界面发送：流式中出现部分文本与停止按钮、结束后回复完整渲染且已持久化、侧栏主题获得标题、第二轮请求携带前文。`test:routes` 43/43。
- 尚未实现：Chief 的团队工具（建任务、运行任务等，原版为服务端远程工具）、steer/插话、附件、问答卡、压缩模型的实际使用；任务闭环在后续里程碑 2 完成（见上）。

## 前端审查修复（2026-10-31）

对照原版 bundle 的逐页审查发现的问题已按区域修复（外壳/工作台、任务与项目、Chief 与定时、设置与团队、资源）。要点：

- 基础设施：原版四语文案表（en/zh/zh-TW/ja，`lib/locales`，来源见 DESKTOP.md）与 `tds.locale` 语言切换；原版错误码映射（`lib/apiErrors.ts`）与 toast；SSE 按原版重连/退避/前台恢复与 seq 校验；双主题（默认浅色，切换 `.light/.dark`、调用桥接 `setTheme`，CSS 补 `prefers-color-scheme` 回退）；localStorage 访问统一防护；阶段文案、相对时间、思考档位改为原版语义。
- 外壳：主题选中态共享（与 `?id=` 双向同步）、新主题为草稿态（首次发送才创建并复用空主题）、会话头菜单（大总管设置/重命名/复制链接/删除，删除前查关注、409 提示）、原版落地页、全局搜索（⌘K/⌘P/⌘J）与快捷键、可折叠/拖宽侧栏与窄屏抽屉、无团队跳转 `/team/new`、桌面 `onNavigate`、看板列/卡片样式与筛选、窄屏分页。
- 任务与项目：标题+规格同时编辑且失败不丢稿、删除/复制/标签/指派、Markdown 规格与勾选项、原版 `filterTodos` 默认隐藏已完成/已关闭、筛选/排序/列表网格/批量操作、置顶、项目设置“基本信息/标签”。
- Chief 与定时：思考档位来自模型（空值为“默认”=null）、模型/压缩模型选择、换 Agent 确认、`?tab=`；定时行用服务端 `todo` 字段，点击编辑，表单按原版字段与 `error_time_past`。
- 设置与团队：单页六标签、四语言选择、原版通知偏好键、API 密钥 Git 权限、团队页只列 Agent、团队设置四标签与头像风格。
- 资源：自定义服务商可手动添加模型、前后端一致的服务商校验、Bearer 开关、批量导入覆盖同名技能并逐项报告、MCP slug 与键值式请求头/环境变量、团队密钥与工具权限、技能搜索/排序/更新。

已知偏差（本轮未补齐）：

- Markdown 由自写子集渲染器 `components/todo/SpecMarkdown.tsx` 承担；原版用 `react-native-marked` + `marked`，bundle 中未带版本号，未安装。
- 生成式头像：原版用 DiceBear 按 `avatarStyle` 生成，bundle 中同样无版本号；本地以底色+首字母代替，头像风格选择会保存但不改变图案。
- 原版的 MCP 入口条、用户菜单、项目双击改名、批量“完成/设负责人”、看板拖拽、RuntimePicker 未做；当时依赖执行器的按钮不渲染；里程碑 2 已在任务详情增加生成计划、确认、停止、继续修改和完成，批量开始与合并仍未实现。
- 未做与原版的逐页截图并排复核（本轮以代码对照 + 自动化渲染/交互检查为准）。

## 全站覆盖与代码规范审计（2026-10-31，2a 收官后）

- 覆盖：43/43 路由全部为真实页面（自动化清单核对），无占位页残留；`PageShell` 的 phase 占位分支已随最后占位页移除（死代码清理）。
- 发现并修复 1 个真 bug：todo 详情相位圆点 `PHASE_BG[phaseDotClass(…)]` 以完整类名为键查色表恒为 undefined（圆点隐形）——改为直接使用 `phaseDotClass`。
- 死代码清理：以 `tsc --noUnusedLocals --noUnusedParameters` 全量扫描，移除 10 处未用导入/变量/参数；现在 strict + noUnused 双检全绿（该检查未设为默认，仅作审计手段）。
- 规范化：相位中文标签收敛到 `lib/phase.ts` 单一定义（原先内联在 todo 详情）；`SplitPane` 移除未用导出；project 页内联的 TextInput 辅助组件并入标准导入；`lib/i18n.ts` 头部写明文案策略（共享界面走 t() 双语字典，页面级中文文案为原版产品文案、保留内联）。
- 结构健康度：无重复定义（PHASE_LABEL/PHASE_BG 等唯一化）；最大页面文件 225 行（providers 表单页），其余均 <230 行；import 深度经脚本统一。
- 复验：`build`、`test:routes` 43/43（个别 WARN 为测试框架自注明的 GPU 截图偶发失败 `[screenshot] UnknownVizError`，页面节点数正常，非应用缺陷）、`test` 8/8。

## 阶段 D 实现记录（2026-10-31）

- Chief 对话 `ChatView`（工作台左栏与 /chat 共用）：真实会话头（标题/重命名 ✎/删除 ✕/折叠）、消息列表（GET /api/conversations/:id/messages，真实空态）、composer——发送执行真实 POST，服务端 501 runtime_not_connected 如实展示，不伪造回复。
- 侧栏会话区真实化：激活高亮（?id=）、悬停重命名/删除（含原版警示文案「将永久删除该主题的消息与会话文件…」）、新建即真实 POST。
- `/chief/settings`：按原版对照重排为标签页（Agent / 章程 / 记忆 / 关注与提醒）+ 压缩模型区；Agent 绑定（含思考强度）与章程为真实写操作；记忆/关注为诚实空态（数据随执行闭环产生）。
- `/schedules`：空态按原版居中布局（时钟图标 + 尚无定时 + 简介 + 新建按钮 + 大总管提示行）；列表/删除为真实接口；新建执行真实 POST 并展示服务端的 schedule_runner_not_connected 拒绝（不保存不会运行的规则）。
- `/document/[docId]`、`/diff-preview`：诚实空态（文档与 diff 是执行产物；diff 解析引擎已在 packages/core/src/diff.ts 恢复，待真实构建数据）。
- 对照记录：大总管设置与定时页双端截图对照（phase-d-*.png）；原版大总管设置为四标签页+压缩模型，本地已同构；定时页空态居中+提示行已同构。已知偏差：composer 暂无语音/附件/@ 图标（均依赖运行时）。
- 验证：`typecheck`×2、`build`、`test:routes` 43/43（0 FAIL 0 WARN）、`test` 8/8、`test:e2e`（注意：需先停掉常驻开发实例，否则单实例锁会让测试实例空转退出——已按此流程复跑通过）。

## 阶段 C 实现记录（2026-10-31）

- 工作台 `/`：SplitPane 复刻 ChiefBoardSplit（Chief 对话左、看板右、可拖拽分割条、可折叠、比例与折叠态存原版键 `tds.chat-board-ratio/-chat-folded`）；看板四列复用恢复的 `groupProgressColumns`（core/progress），列/卡几何按原版实测逐项对齐（列宽 280、surface-secondary 底、radius 12、内边距 9、列距 12、表头 12px/500；卡片 262 宽、pad 10×12、radius 8、浅色纯白 `--card` 新增 token、标题 14/500、meta 10/400）；数据 `GET /api/teams/:id/progress` + SSE `todo/todo_delete/reconnect` 实时更新（400ms 去抖重载）。
- `/todo/[id]`：按原版文档式布局重排（面包屑 → 大标题 → 阶段徽章/#seq/负责人/规划/执行 内联元信息行 → 规格说明（空态「尚无描述」+ 创建时间戳）→ 运行历史空态）；标题/规格编辑、关闭/重开为真实写操作。
- `/project/[id]`：按原版重排（仓库横幅的本地语义版、搜索行、圆形勾选框行式列表 + 负责人 + 时间）；搜索复用恢复的 `todoSearchMatcher`；勾选框如实反映 done/closed，勾选完成属执行闭环并注明。
- `/project/[id]/files`、`/file/[projectId]`：无仓库真实空态；`/inbox`：待你处理列表（复用 `gateHolderOf`）。
- 侧栏「新任务」接通全局 NewTodoModal（项目选择 + 标题/规格 → 真实 POST → 跳转详情）。
- 实测对照方法：审计脚本对原版（4399，/api 反代到 4317 共享同一数据）与本地双端跑同一套 DOM 测量（列/卡几何、字号、底色）；对照截图存 `docs/screenshots/phase-c-*.png`。
- 诚实边界：原版卡片的「开始/确认/重跑」按钮与勾选完成依赖构建接口（本地 501），一律不渲染/不可点并注明；看板筛选器（创建者/持有者）暂缺。
- 验证：`typecheck`×2、`build`、`test:routes` 43/43（0 FAIL 0 WARN）、`test` 8/8、`test:e2e` 通过（工作台渲染 3 条种子任务四列看板 + Chief 占位）。

## 阶段 B 实现记录（2026-10-31）

- 共享层：`lib/i18n.ts`（zh/en，跟随系统 locale，与原版行为一致）；`components/ui.tsx`（Button/TextField/ChoiceRow/Card/ListRow/EmptyState/Modal/SecretOnce/Badge 原语，全站唯一实现）；`lib/stores.ts` 扩展 user/api-keys/providers/secrets/skills/mcp/agents/usage 的加载器与 store。
- 真实 CRUD 页面：设置（外观/语言/通知偏好/关于）、账户（改名）、团队（成员+Agent、新建 Agent 弹窗）、新建团队、团队设置（改名/头像风格）、API 密钥（创建-明文只显示一次-吊销）、新建项目、项目设置（改名/描述/级联删除确认）、模型服务（厂商 Key 与自定义接入点表单、经桌面主进程探测模型、密钥只写）、密钥（团队/项目作用域、只写不读）、技能（列表/详情/桌面桥扫描导入/手动粘贴）、Agent 详情（模型/思考强度/默认技能/连接授权）、成员详情、机器（本机真实 idle 状态+空列表）、用量（三区间真实零数据）、连接/MCP 服务器（HTTP/stdio 自定义连接，两路由共享一份实现）。
- 本地语义页（不调用未实现接口）：反馈、GitHub×2、升级、登录（自动回工作台）、引导、二维码×2、MCP、管理页×3（非管理员空态）。
- 诚实边界示例：模型探测在浏览器标签页提示需要桌面环境；连接的 OAuth 目录标注云功能不可用；执行类能力均标注属于后续阶段。

## 阶段 A 实现记录（2026-10-31）

- `src/renderer` 为独立 npm 包（Expo SDK 57、expo-router、React 19.2.3、react-native-web 0.21、NativeWind 4.2 + Tailwind 3.4、react-native-svg），版本经 `npx expo install` 对齐。
- 设计 token 从原版 CSS 逐值恢复（`global.css` 变量 + `tailwind.config.js` 语义色 + `theme/tokens.ts`）；字体为原版同两个 woff2，置于 `public/fonts`；图标为原版 bundle 内联 SVG path 数据重建（原版无图标库）。
- 复用接线：新增窄类型模块 `packages/types/src/{todo,thread,avatar,attachments}.ts`（逐行号标注来源）；恢复 `packages/core/src/todoList.ts`（bundle 模块 707）；core 四个文件的 `@tds/types` 引用改写到窄模块。`packages/types/src/index.ts` 仍为证据源码、禁止导入。
- 基础设施自写：`lib/api.ts`（createApi 语义）、`lib/sse.ts`（原生 EventSource + 重连 + 10s stale）、`lib/store.ts`（useSyncExternalStore）、`lib/stores.ts`（session/teams/projects/members/threads + SSE 增量）、`lib/bridge.ts`。
- 关键配置事实：`web.output:"single"` SPA；路由 baseUrl 必须设在 `expo.experiments.baseUrl:"/app"`（`web.basePath` 只影响静态多页导出，SPA 模板不消费它）；NativeWind 入口 `global.css` 必须含 `@tailwind base/components/utilities` 三指令，否则 Web 导出零工具类（本阶段调试中实际踩中并修复）；metro 层级查找必须保留（expo 自带嵌套 `expo/node_modules/expo-modules-core`）。
- 已知偏差（后续阶段处理）：Search/New task 按钮为禁用占位（属工作台阶段）；侧边栏折叠组默认展开。

## 历史记录：原版构建阶段（2026-10-31 已移除）

移除前曾用原版 Todos Web build 跑过 `npm run test:routes`：43 个路由在 Electron 中全部渲染，无错误边界页。当时页面调用、而本地仍返回 501 的接口，新前端写到对应页面时需要补齐或安静降级：`POST /api/analytics/first-touch`、`POST /api/teams/{id}/onboarding/setup-event`、`GET /api/teams/{id}/machines/hosted`、`POST /api/machine/enroll`、`GET /api/todos`、`documents/{id}`、`feedback`、`projects/{id}/branches|tree`、`github/repos|installations`、`qr-login/*`、`machines/{id}/activity`。（阶段 A 的占位页已做到零 501 调用；该清单继续约束 B–D 的真实页面。）

## 当前边界

- Chief 会话和单个 Todo 的规划/确认/执行/人工审阅已接通真实 pi，本机 Git worktree 与 Diff 已接通。Chief 团队工具已接通核心集合（读取、建/改 todo、运行、确认、停止、生命周期，见上）。托管推送、MCP、定时触发等仍未接通，相关请求明确返回 501，不伪造成功。
- 计划/变更文档、Diff 和快照使用真实运行产物；完整仓库树/单文件浏览、问答卡、附件仍未实现。
- SQLite 是本地实现选择，不代表原版数据库技术。
- 尚未验证正式安装包、asar 中 Next 运行、macOS/Windows/Linux 安装包与升级/卸载行为。

## 每轮开发检查

变更 TypeScript/API/存储运行 `npm run typecheck` 与 `npm run test`；前端变更另跑 `npm run typecheck:renderer`；变更构建入口运行 `npm run build`；桌面生命周期、preload 或资源定位变更需重新运行 `npm run test:e2e`；页面变更运行 `npm run test:routes`，并与原版页面并排对照（`npm run dev:original` 起参照，本地 `npm run dev` 或测试截图）。发现未验证项时更新本文件，不将计划或空响应当作验收证据。
