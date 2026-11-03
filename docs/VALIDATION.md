# TaskHive 当前验证记录

状态对齐日期：2026-11-02（Asia/Shanghai）。本文保留各轮实际验收记录，阶段计数与局部“未实现”描述反映当时状态；最新范围以本节和文末“当前边界”为准。43 个路由均能渲染且无错误边界页，不等于完整复刻。

## 当前状态与验收范围

- 阶段 2–3：桌面框架、43 个自写前端路由、本地 SQLite 数据与管理接口、SSE 已完成。
- 阶段 4：Chief 真实 pi 会话及团队工具、单 Todo 的隔离规划/确认/执行/Diff/合并、独立 AI 审核与修订、冲突自动解决、本机登记、问答卡和执行中插话已实现。
- 阶段 5：定时触发、默认技能/MCP/密钥注入、Agent 记忆、附件、本地 Git 导入与浏览、七类删除确认卡、核心输入卡、Build 与 Chief 检查点回退、加密备份恢复、持久任务队列/共享并发/有限安全重试、Chief 任务关注/只读汇报/本地通知和 macOS arm64 本机打包已实现。每项细节与偏差见下方专题。
- 最近完整测试（2026-11-02，桌面 CLI 漏检修复）：`npm test` 50/50、根与 renderer 类型检查、完整构建、43 路由冒烟通过，见下节。此前（团队设置引导）：`npm test` 36/36、根与 renderer 类型检查、完整构建通过。新增纯函数和真实 API 设置门槛测试；桌面和包内复验见下节。局部章节的计数是历史套件规模。
- 默认套件使用本地确定性模型，真实 pi、工具、Git、IPC、SSE、SQLite 与界面参与测试。HTTP MCP 已补专项覆盖；单独 live 验收用已保存的 DeepSeek `deepseek-flash` 和公共 DeepWiki，在开发服务与 macOS 包内成功规划并停在确认。其他厂商/模型、私有 MCP/OAuth、网关与配额异常仍未联调。
- 2026-11-02 文档对齐后已补齐发现的 Chief 章程/压缩模型执行缺口，详见下节；这轮使用隔离本地模型，未新增真实厂商调用。43/43 仍指此前路径/DOM/API 检查，截图失败不算视觉验收通过。

## 新增 Agent 运行时与模型菜单修复（2026-11-03）

上一版在表单内展开运行时列表，改变了弹窗尺寸及字段位置；模型列表仍被弹窗滚动区裁切。运行时、模型和思考档位的菜单现在共用浏览器浮层，脱离表单布局但保留在弹窗的焦点范围内。下方空间不足时可以向上展开，长列表独立滚动。

`npm run test:create-agent` 在旧版复现布局移动与选项裁切。新版在 1200×900 和 900×500 的视口验证弹窗及字段位置不变、五个运行时选项可触达、长模型列表可滚动并用鼠标选中末项、小窗口中模型菜单向上展开，以及 Escape 和点击外部只关闭菜单。另验证 Pi ↔ Codex 切换模型目录和 Agent 保存结果。使用隔离数据与模拟 CLI，无真实模型调用。

## dsh/ZCode 桌面 CLI 漏检修复（2026-11-02，最新）

先前“本机未安装”是误判：两者都安装了桌面应用，但没有 PATH 中的命令。现在系统/用户 Applications 的 dsh launcher、ZCode zcode.cjs 都纳入补查。dsh 自定义网关的 apiKeyEnv/owner .env 也接通，不再要求必须有官方 DeepSeek 登录；只传模型所需环境变量，源文件不改写。真实探测分别得到 dsh 0.2.1-rc.5 / no_limits / 57 模型、ZCode 0.17.1 / ok / 57 模型。新增两项先红后绿的回归，两项类型检查、完整构建、50/50 默认套件和新包签名检查通过。开发实例已重启，原 API 从 not_installed 变为两者就绪。更详细记录和包内复验见 `RUNTIME-CHECK-2026-11-02.md`。没有调用这两个 Runtime 的真实模型。

## 外部 Runtime 缺口补齐（2026-11-02，最新）

登录 shell/安装路径、认证变化刷新、Codex requires_openai_auth 校验与选中 provider 重放已修复；Agent runPresets、任务分阶段配置/更换执行者、服务商 Runtime 标签、订阅窗口和 Token runtime 身份已接通。真实 Codex 首轮发现 effective config 中未选中的 provider auth 默认值不能重放，回归测试先复现，再通过仅转发选中 provider 修复。

验证：两项类型检查、完整构建、**48/48** 默认测试、**43/43** 路由检查通过。真实 Claude Code/Codex 均通过 Chief 续接/原生回退及 plan → confirm → implement → review，临时工作树准确生成 result.txt，原仓库不变。dsh/ZCode 的首轮/续接/MCP/停止/检查点仅做协议夹具。ego-browser 实际验证 CLI 模型标签/目录、订阅 25% 窗口/刷新、预设编辑保存与任务配置入口，并目视检查截图。

macOS 包已重新生成，ad-hoc 签名检查和最终包内工作流冒烟通过；包内真实 Claude Code/Codex 的续接、回退及隔离任务均通过，精简 PATH 下探测仍成功。启动任务预设改成内联胶囊并新增真实鼠标命中/点击/持久化回归，完整桌面任务 UI 专项通过。详细结果记录在 [RUNTIME-CHECK-2026-11-02.md](RUNTIME-CHECK-2026-11-02.md)。未验证真实 dsh/ZCode 厂商，也未把夹具测试冒称真实 CLI 联调。

## 外部 Runtime 与 Chief 切换（2026-11-02）

范围：Claude Code、Codex、DeepSeek Harness（dsh）、ZCode 四个外部 Runtime，依据 [TODOS-CHIEF-RUNTIME-ANALYSIS.md](TODOS-CHIEF-RUNTIME-ANALYSIS.md) 第 10 节。

- `tests/integration/runtime-switch.test.mjs`：真实 HTTP/SQLite/执行器，加一个模拟 `codex app-server`（`tests/integration/fixtures/fake-codex.mjs`）和本地确定性 Pi 模型。覆盖探测与版本、只含 Pi 的 `/models`、机器上报的外部目录、不支持的 Runtime / 未报告的模型 / 本机关闭时的 409、只改描述时不重新校验、切换 Runtime 清除 Chief 思考档位覆盖、Pi → Codex 交接（新原生 Session，带记录和"请重新查询状态"提示）、下一轮 `thread/resume` 续接、Codex → Pi 开新 Pi Session（不沿用旧的那份）、`pastRuntimeSessions` 保留旧 Session，以及 CLI 通过 MCP 桥拿到 Chief 平台工具并成功调用只读的 `providers`。
- `tests/unit/runtime.test.mjs`：外部目录合并（按探测时间、去重、排除关闭和未登录）、RuntimePicker 可用性（未探测不等于未登录）、`useRuntimeSwitch` 的目标模型、可执行文件查找的 override 模式。
- 真实 CLI：对本机 Claude Code 2.1.316（5 个模型，约 0.2 秒）和 Codex 0.166.0（8 个模型，约 1.3 秒）执行了探测。探测不发送模型请求。**没有**用真实 CLI 跑过对话轮次；当时 dsh/ZCode 因路径漏查误报未安装，后续已补桌面包识别并验证真实探测；当时驱动没有运行验证。
- 43 路由冒烟：Agent 详情、Chief 设置、机器详情等改动页面均渲染且无错误；未做视觉验收。
- 未覆盖：任务（Build）在外部 Runtime 上的执行与回退（回退规则已实现：外部或交接后新建的 Session 只回退代码，下一轮开新 Session），Claude/dsh/ZCode 驱动的原生回退。

## 团队设置引导对齐（2026-11-02）

根据 [ONBOARDING-SETUP-GAP.md](ONBOARDING-SETUP-GAP.md) 和 Todos v0.1.23 bundle 实现全局设置弹窗：旧路由兼容跳转、管理员首次打开、关闭/再次触发、本机自动登记、运行时两张卡、内嵌服务商/Chief/项目表单及自动绑定。进度判断区分登记完成与机器当前在线；Chief 发送要求完整设置，Build 启动只要求机器/模型。外部 CLI 尚未接入，显示无可用状态。推荐模型采用已公开的本地规则，不能称为恢复了云端推荐算法。

`tests/unit/setup.test.mjs` 验证完成组合、两种操作门槛、可见步骤和返回顺序。`tests/integration/setup.test.mjs` 使用真实 HTTP/SQLite，覆盖缺机器/模型时 409、不写消息/Build、不改主题标题、模型排序/删除后的推荐、团队隔离、删除最后服务商后重新拦截，以及登记但离线仍保留 `machine_offline`。执行类回归测试现在通过真实登记/激活 API 建立前置条件，模拟重启后恢复执行器；Chief 工具套件关闭自动唤醒计时器，避免独立测试轮次相互抢占，唤醒行为仍由 followups 专项覆盖。全套 **36/36** 通过。

真实 Electron 专项 `tests/e2e/smoke-setup.cjs` 使用全新临时数据，验证自动登记并跳过机器步骤、关闭后发送保留草稿且不创建主题、Chief 默认名称/模型和绑定、绑定失败后重试不重复创建、内嵌项目创建、已完成时旧引导地址跳转且不弹窗。另模拟登记成功后激活凭据失败，验证离线登记仍保留、错误可见、点击重试真正重新激活并恢复在线（预期 IPC 错误会出现在日志）；删除最后服务商后，设置提示通过新增 `provider` / `provider_delete` 团队事件实时更新，事件使用同一公开字段过滤，不下发密钥。浏览器调试模式另外验证手动登记、内嵌模型服务添加和项目创建。截图已目视核对：[运行时](screenshots/onboarding-runtime.png)、[团队](screenshots/onboarding-team.png)。测试不调用真实厂商，不修改日常项目数据。

完整 Electron 任务流程通过：规划/修订/确认/执行、独立审核与冲突、问答卡、七类 Chief 确认卡、回退、Markdown/头像、队列、关注/通知、机器接单开关和移除后重新登记。共享 Checkbox 补上 RN Web 实际读取的 `aria-checked`；旧脚本改为等待开关保存与界面状态完成后再点击。43 路由首轮 42 页正常，1 页在并行重构建时抓取到空白；构建稳定后该页定向复验正常，最终各页均无 renderer console error 或 API 失败。不将这套页面冒烟等同于逐页完整视觉验收。

macOS arm64 包已更新；包内实际二进制冒烟通过自动登记、资源一致性、Chief 执行/回退/确认卡、队列和关注通知的退出重启恢复。最终界面修正后再次打包并检查签名及 renderer 资源一致性。根/renderer 类型检查和完整构建通过，最终构建的设置专项 **3/3** 复核通过。

本轮保留本地仓库适配，未加入托管 Git、套餐、遥测、外部 CLI 登录/探测或新的 Runtime 执行器。已有 Agent 但未绑定 Chief 时的全局完成判断仍按原版规则；团队步骤单独以 Chief 绑定为准。

## 阶段 5：Chief 章程与独立压缩模型执行接线（2026-11-02）

实现：`postChiefMessage → startChiefTurn → ExecutorStep` 每次启动新 Chief 轮次读取当前章程与压缩模型。非空章程追加至系统提示；设置页和 `update_team` 输入卡修改在下一轮生效，旧主题续接也适用。正在运行的轮次保持启动快照。自动汇报同样读取设置，但仍只有既有只读工具，没有因章程扩大权限。

`src/executor/compaction.ts` 参考原版 machine `compactionTrimExtension`（`../todos/machine-beautified/machine-dist.js:5176–5237`），通过程序内置 `session_before_compact` 扩展调用 pi 1.0.0 的 `compact()`；没有另写分段、摘要生成或检查点算法。外部/项目扩展仍关闭。所选模型只负责达到阈值后的摘要，回复继续用主模型；`null` 使用 pi 默认。执行器只从该团队下发的模型解析选择；模型已删除、凭据不可用或摘要失败时警告并回退主模型，用户停止则传播取消，不发起回退、不落半截摘要。成功摘要用量按实际 provider/model 单列，避免记到回复模型。

契约：章程限定字符串且最多 20,000 字符；压缩模型限定 `null | {provider,modelId}`，验证团队内模型可用性，拒绝跨团队/缺失模型引用。格式错误与不存在模型均不写入本次 PATCH；前端补充本地化错误与一致的模型引用类型。

验证：新增 `tests/integration/chief-settings.test.mjs` 使用真实 API、fork IPC、pi、SQLite 与持久 JSONL 会话；本地模型端点上报上下文用量，并用长对话真实触发 pi 自动压缩。断言系统提示含章程、旧主题章程替换/清空、独立模型与凭据、摘要检查点及下一轮续接、服务重启后继续、切换摘要模型、默认主模型、失败回退、压缩中停止与连接关闭、半截摘要不入库、删除提供方后的回退、跨团队与格式校验、按实际模型计量、压缩开始/结束 SSE。`documents.test.mjs` 增加输入卡修改章程后下一轮系统提示断言。最终 `npm test` **33/33**、两项类型检查和完整构建通过；不声称已检验真实厂商所有模型的摘要质量。

交付复验：`npm run package` 已更新 `release/mac-arm64/TaskHive.app`；`codesign --verify --deep --strict` 通过。指定 `TASKHIVE_TEST_APP_ROOT` 读取该包的服务端/执行器后，上述新增专项 **1/1** 再次通过；`node tests/e2e/smoke-packaged.mjs` 启动真实应用二进制，验证资源一致性、Chief 执行/回退/确认卡、队列与关注通知的退出重启恢复，结果通过。全部使用临时数据目录和本地模型端点，不修改日常项目数据。本轮没有界面布局变化，未重跑 43 页截图或全量桌面点击流程。


## 文档对齐核对（2026-11-02）

此前文档轮核对产品源码目录内全部 8 份 Markdown，下表保留当时发现的问题；其中章程/独立压缩模型的执行缺口已由上方专题补齐，当前状态已同步回各文档。当前源码/调用链确定“是否已实现”，测试与运行记录确定“验收到什么范围”；未重跑的验收不改写成新结果。原始 Todos 取证目录与静态审计中的原版规格仍保留原意。

| 文档 | 发现的不一致或缺漏 | 本次对齐 |
| --- | --- | --- |
| README | “一切本地”容易误读；缺多 Agent 的实际边界；43 页与完整视觉验收混写；未列 Chief 配置执行缺口 | 明确外部模型/MCP 网络、角色分工/并发、验收范围及只保存的配置；补最新截图与实际操作入口 |
| API-CONTRACTS | 审核容量满仍写拒绝；启动/复用计划表格漏队列语义；定时章节还称关注和本地失败通知未实现；普通 Chief 的资源工具被误列缺失；MCP 授权未区分自动汇报 | 按 taskRuns/followups/cards 的实际分支修正，补章程/压缩模型未接线及事件边界 |
| CLAUDE-SESSION-RECOVERY | 进度标题仍为 11-01；最新缺口和验收限定不完整 | 更新至 11-02，补多 Agent、配置未生效项和当前待办 |
| REPLICATION-PLAN | 缺少分级的下一阶段；网络与“完成”的表述太宽 | 区分待接线、待开发、待验收和范围外，限定 renderer 网络与运行验收含义 |
| DESKTOP | 没有集中说明配置保存不等于执行；退出流程、macOS 隐藏窗口与退出的关系容易误读 | 补运行接线缺口、关闭顺序与通知/调度生命周期 |
| SOURCE-AUDIT | 原版能力清单与本地完成度仍可能混淆 | 增加阅读边界与本地状态入口，保留原材料日期、章节索引与哈希 |
| renderer README | 缺章程/压缩模型的“只保存”说明；验收说明仍偏重前一轮库替换 | 补当前交互入口、配置与执行区别、页面/截图检查边界 |
| VALIDATION | 历史专题中的“未实现”容易被当成现状；当前边界漏部分配置与编排缺口 | 增加本核对表与下方缺口分类，为旧专题添加历史边界提示 |

### 当前仍需推进的内容

| 类别 | 内容 | 状态与依据 |
| --- | --- | --- |
| Chief 编排 | set_wake、message_chief、update_topic_brief | **未实现**；已有任务关注/只读汇报不能代替定时唤醒、任务主动联系 Chief 或主题简报 |
| 任务辅助 | withChecklist、其余输入卡动作、审核终端验证 | **未实现**；输入卡目前仅 set_secret/update_team，独立审核仍不开放 bash |
| 文件与仓库 | 图片标注、Office 渲染、PDF 文本提取、HTML 打包下载、分支同步与工作树清理 | **未实现**；已有 PDF/附件显示与下载、Git 只读浏览不等于这些增强能力 |
| 运行与权限 | 可选工具授权对应的实际工具、外部 CLI 运行时、按需技能加载、desktop 独占租约 | **未接入**；多 Agent 配置及持久并发队列已存在，实际执行运行时为 pi |
| 通知渠道 | 邮件、摘要、退出应用后的远程推送 | **未实现**；现有本地通知与系统通知桥接已接通，macOS 隐藏窗口仍会保持服务运行 |
| 手工验收 | OS 系统横幅/权限、更多厂商模型/私有 MCP、真实厂商编码/审核/合并 | **未充分验收**；DeepSeek + 公共 DeepWiki 目前只证明只读规划链路 |
| 原版对照工具 | 旧 bundle 与当前本地 API 的完整兼容 | **未实现响应适配**；代理只改 Origin/Host，原版 plan 枚举与本地 local 值不同；取样对照不等于全量兼容验收 |
| 平台验收 | Intel/Windows/Linux、升级卸载 | **未验收**；当前可用包为 macOS arm64，未做 Developer ID 公证 |
| 本地版范围外 | 托管推送/PR、云登录/云机器、支付、OAuth、OTA | **当前不纳入交付**；与“已有代码但未测”区分，不因一张兼容页面存在就认为已实现 |

Chief 配置执行接线已完成。接下来可推进独立定时唤醒与任务主动联系 Chief；现有关注/只读汇报保留当前权限边界。

## 阶段 5：Chief 关注、只读自动汇报与本地通知（2026-11-02）

实现：`followups.ts` 统一持久化关注、状态游标、通知与待汇报记录；Chief 的 `watches/watch_todos/unwatch_todos`、创建/派发/设定定时规则时的自动关注，共用任务/主题的团队校验。事件过滤默认 gate/done；任务失败、关口审核失败、问答始终可唤醒；过滤掉的更新只保存主题消息。无定时规则的终态消费关注，定时任务持续关注。未配置/忙碌/容量不足时保留待汇报，恢复后重新校验当前状态；取消关注/换主题/删除会阻止旧记录发送。

自动汇报只提供团队状态读取工具；服务端白名单复查，执行器不注入附件、MCP、密钥、问答/确认/输入卡或记忆写工具。计划确认、任务执行/修订/完成和合并仍需手工操作或用户发起的普通 Chief 轮次。发送前持久化 claimed；重启不重放不确定的模型轮次，通知和主题消息保留。内部提示隐藏且不作为回退锚点。通知摘要复用原版 markdownExcerpt，避免显示原始 chip 链接。

界面：Chief 设置的关注列表显示真实任务并可打开/取消关注；主题内显示更新及模型汇报，侧栏未读、打开主题已读；设置 → 通知提供本地通知列表、跳转和全部已读。前台页内提醒，后台使用现有系统通知桥接并遵守 push 开关。无邮件/摘要或应用关闭后的远程推送，未新增 set_wake、message_chief、主题简报或自动执行委托。

验证：`tests/integration/followups.test.mjs` 使用真实 API/pi/SQLite/Git，覆盖静默过滤、失败越过过滤、只读工具与权限、通知去重/已读、跨团队拒绝、取消/移动关注、未配置 Chief 后重启补报、审核失败仍保留关注、定时任务持续关注、定时派发失败逐周期去重、已领取中断不重放。Chief 工具测试增加创建任务自动关注的断言。最终 `npm test` 32/32，两项类型检查、完整构建通过；新专题测试含真实模型执行器，模型回复由本地端点控制。

Electron 桌面流程已验证：关注页 → 任务修订 → 自动汇报 → 打开主题清除未读 → 通知页全部已读 → 取消关注。截图：[关注列表](screenshots/stage5-chief-watches.png)、[主题汇报](screenshots/stage5-chief-followup.png)、[本地通知](screenshots/stage5-local-notifications.png)。最终版本已复验并目视核对截图，通知正文不再包含内部链接格式。`npm run package` 更新 macOS arm64 本机包，`codesign --verify --deep --strict` 通过。实际包内 smoke 通过 Chief 回退/确认卡、队列重启，以及未配置 Chief 时保留关注通知、退出重启、恢复配置后继续汇报、只规划不实施、已读与取消关注。43 个路由已逐项核对期望路径、DOM、错误边界与 API：隐藏窗口复跑全部通过，无应用控制台错误或 API 失败。两次路由截图过程有 Electron `UnknownVizError`（首轮末 10 页；隐藏窗口复跑 43 页均无法截取），不将这些截图算作视觉验收证据；本轮关注/通知视觉验收使用完整桌面任务流程成功生成的上述三张截图。OS 系统通知桥接已接入；自动测试关闭 push，未人工验证实际系统横幅/权限设置。自动汇报使用确定性模型，不声称真实厂商在所有场景下均可正确解释任务状态。

## 阶段 5：HTTP MCP 与真实模型/公共服务联调（2026-11-01）

新增 `tests/integration/mcp-http.test.mjs`，真实 pi、API、SQLite、Git 与 HTTP MCP 测试服务，只有模型回复为脚本。覆盖 JSON/SSE 两种响应、会话与协议头、工具分页、认证凭据轮换/加密/不进入模型上下文、401、列表失败、工具错误、断连、调用中停止、取消通知不响应、获取工具列表时停止、初始化时停止与清理。`npm test` 31/31，两个类型检查、完整构建通过；未更改前端界面，43/43 路由与桌面全任务流程沿用上一轮记录。

发现并修复两个停止问题：pi-mcp 在取消调用时先拒绝等待者，再异步发送通知，执行器随即关连接会中止通知。最小复现中立即关闭时通知缺失，延后关闭可送达；本地传输适配现在等待在途取消通知发送，最多 1 秒，随后正常关闭，未增加固定延时或改写依赖。另将准备阶段的停止信号传入 `listTools`，不再等待 15 秒超时。测试验证正常取消通知到达、无响应时仍有界清理、初始化按协议不发送取消通知、取消准备后不再调用模型。

新增手动联网脚本 `tests/e2e/smoke-live.mjs`，命令 `npm run test:live`、`npm run test:live:packaged`。脚本只从 TaskHive 配置快照提取所选模型，使用临时数据目录/仓库；不读取日常项目内容，不改现有配置，密钥只在内存/执行器及临时加密存储中使用，清理临时数据。不会纳入 `npm test`，需要网络和已配置的模型，可能产生真实 API 费用。环境变量选择见 README。

实际验收：现有 DeepSeek `deepseek-flash`（`api.deepseek.com`，`openai-completions`）在开发服务和 macOS 打包应用均成功：模型用 `read` 读取临时 README，再用 `mcp__deepwiki__read_wiki_structure` 查询公开的 `microsoft/TypeScript`，收到真实 Wiki 目录，生成非空计划并停在 `confirm`。每次仅一个 plan 轮次；没有实施/合并，原始与任务工作树均干净。测试保存的用量元数据分别为 input 3612/cache-read 3712/output 275、input 4079/cache-read 3328/output 300；自定义模型价格未配置，记录里的 costUsd=0 不代表厂商免费。

`npm run package` 已更新本机包，签名检查通过，打包版 live 测试使用包内执行器（不从开发目录覆盖执行器入口）。本轮只证明该模型和该公共只读服务的上述流程，不宣称所有厂商、私有凭据/OAuth、任意工具和真实代码变更均已验收。协议与服务依据：[MCP Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)、[DeepWiki 官方接入说明](https://docs.devin.ai/work-with-devin/deepwiki-mcp)。

## 阶段 5：持久队列、共享并发与有限安全重试（2026-11-01）

实现：SQLite 保存任务等待与已领取状态；初次批量任务按先后派发，后续步骤满载时保存显式操作，默认全局并发 4，登记机器上限与全局取小值。等待不占执行位；Chief、模型轮次、准备与合并共享容量。设置 → 通用提供并发、重试上限、暂停/继续；任务页展示等待位置、阻塞原因/退避时间并可取消，机器页可单独配置容量。

重启只恢复未执行的队列任务，准备中的既有工作树核对后复用；运行中断仍失败且需人工处理。自动重试默认 0，可设最多额外 3 次，按 2/4/8 秒退避；仅限没有输出、工具、问答、插话或文件修改的瞬时生产轮错误。派发前重新核对 HEAD 与工作树，发现用户修改即停止；审核、合并与 Chief 不自动重放，计划确认和最终合并仍由人工决定。

验证：`npm test` 30/30、根与 renderer 类型检查、生产构建通过。`tests/integration/task-queue.test.mjs` 通过真实 API/SQLite/pi/Git 和可控时钟验证容量 1 的顺序、等待不建工作树、取消、满载确认、计划关口、暂停/重启、已领取准备恢复、2/4 秒退避与重试耗尽、默认禁用、401 不重试、读/写工具后错误不重试、干净执行轮瞬时错误重试、等待期间修改文件阻止重试、取消退避不复活。机器测试同步覆盖任务与 Chief 满载时排队。43/43 页面渲染检查通过。

Electron 完整任务流程通过：设置保存并发 1/重试 2、暂停后真实启动入队、取消后恢复「开始」、重新入队、跳转设置继续、只规划并停在确认；无界面 console error。截图：[排队任务](screenshots/stage5-task-queue.png)、[队列设置](screenshots/stage5-queue-settings.png)，已目视核对。

`npm run package` 更新 macOS arm64 本机包，`codesign --verify --deep --strict` 通过。`node tests/e2e/smoke-packaged.mjs` 通过实际包内服务/执行器、前端文件一致性、Chief 回退/确认卡，以及队列暂停、退出进程、重新启动同一数据目录、设置/任务保留、继续后停在确认关口的验证。模型为确定性本地端点。当前本地单服务调度，没有多进程租约、优先级、跨机器分派或任意失败重放。

## 阶段 5：原版渲染库、完整删除确认卡与 Chief 回退（2026-11-01）

> 本节 29/29 是该轮规模；目前总数为 33/33。后续加入的队列、HTTP MCP、关注/通知与 Chief 配置接线记录在更上方。

实现：

- Markdown 改用 `react-native-marked@8.3.3` + `marked@18.1.2`，删除自写 Markdown 子集解析器。任务项沿用原版模块 698 的 sentinel/index 规则；原有引用 chip、附件、任务勾选接口继续共用。GFM 表格、嵌套列表/行内格式、引用、代码交给库解析；表格适配正文列宽，可执行 URL 不可点击，HTML 仅作文字。
- 头像改用 `@dicebear/core@9.4.2` + `@dicebear/collection@9.4.2`，十种风格实际生成 SVG，seed/128px/缩放与位移来自原版模块 1084。Agent、任务、Chief 共用 AgentAvatar。风格切换有真实预览并持久化，补上浏览器 `aria-checked`，移除旧的未接入提示。原版精确依赖版本未恢复，本地只声称采用同库与兼容版本。
- 确认卡补全 `delete_skills/delete_mcp_servers/delete_providers/delete_topics`，与已有任务/Agent/密钥合计七类。取消无副作用；重复确认拒绝；逐条报告部分失败；跨团队不可提议；禁止通过卡片删除当前主题。技能/连接删除会清理 Agent 授权，主题删除会清理其消息/文档/插话与附件引用，前端导航和本地化结果沿用原版契约。
- Chief 用户消息可恢复到该轮之前（包括第一轮之前），对话与 pi 会话一起截断，原文回填输入框，其他窗口通过事件重读。新历史记录精确会话叶子，旧历史以 pi 时间戳定位；pendingRestore 与原子文件替换支持启动/下一轮恢复，检查点缺失时暂停新轮。已执行的任务、资源更改、记忆、定时和用量保留，已决定的确认/输入卡不重新执行；确认框明确说明。

验证：两项类型检查与完整构建通过；`npm test` 29/29。扩展 `tests/integration/documents.test.mjs`，真实 pi/执行器/API/SQLite/Git 验证七类卡片、授权清理、部分失败、跨团队/自删拒绝、Chief 回退与新请求的实际历史、旧记录兼容、回到空会话、运行中拒绝、启动重试、缺失叶子阻止新轮及修复后恢复。43/43 路由检查无渲染错误或 API 失败。扩展 `smoke-task.cjs`，真实界面点击四类新增删除卡与 Chief 恢复，验证原文回填；GFM 表格/嵌套格式、代码围栏不产生勾选框、点击任务项写回源码；十种头像 SVG 各不相同，风格切换刷新后保留。此前两次桌面复验揭示头像 aria 状态未映射到浏览器，已补显式 aria-checked 后通过。删除旧头像提示后，最终桌面流程复验通过，任务勾选还检查了浏览器 aria-checked 的实际更新。`npm run package` 已重新生成当前本机应用，`codesign --verify --deep --strict` 通过；新增 `tests/e2e/smoke-packaged.mjs` 用实际应用二进制及隔离数据验证包内启动、前端资源与当前构建逐字节一致、真实 pi Chief、会话回退与新增确认卡通过。已查看三张专题截图：`stage5-chief-restore.png`、`stage5-markdown-library.png`、`stage5-dicebear-library.png`。

边界：只补齐删除确认卡，其他 MCP/服务商/外部项目/GitHub/应用连接/反馈输入卡仍未接入；Chief 没有 Git 工作区，回退不能撤销工具副作用。确认卡提出端与 Chief 恢复字段仍为本地重建，不宣称原云端实现或整套 Markdown 高级扩展/逐像素 1:1。测试继续使用本地确定性模型，未调用真实厂商。

## 阶段 5：数据备份与恢复（2026-11-01）

TaskHive 独有功能（原版数据在其云端，没有用户可见的备份）。设置 → 通用 → 「数据」：输入两次密码（至少 10 个字符，明确提示忘记密码则无法恢复）创建加密备份，经原版下载保存对话框保存；选择备份文件并输入密码恢复，校验通过后应用自动重启完成。契约、格式与流程见 API-CONTRACTS.md「数据备份与恢复」。

- 加密：仅用 Node 内置模块。scrypt N=2^18、r=8、p=1（256 MiB；本机 node 约 0.4 s、Electron 内约 0.55 s），AES-256-GCM 按 1 MiB 分块流式加密，分块 nonce 含序号与末块标记、明文头作 AAD，截断、重排、追加、改头、改字节都会被发现；密码与派生密钥不写日志、错误、文件或环境变量。
- 包含：SQLite 一致快照（全部集合：项目、任务、Build 与运行记录、消息、计划和卡片、Agent、记忆、定时、模型服务、密钥、技能、连接、机器登记与机器身份、附件索引、用量）、`secrets.key`、附件、pi 会话及其文档副本、Chief 目录。不含：Git 工作树（按分支重建）、每步临时目录、临时文件、WAL/SHM、日志与界面偏好。
- 恢复先在暂存目录完成解密与校验，再在下次启动、存储打开前改名替换；替换前的整个数据目录（含 worktrees）保存在 `<userData>/backups/pre-restore-<时间>-<随机>/`，与数据目录同样敏感。有运行、合并、回退或 Chief 轮次时 409；暂存后到重启前的修改一律 409。

验证：`tests/integration/backup.test.mjs`（真实执行器、pi、Git、SQLite；测试用全局开关把 scrypt 降到 N=1024 并断言生产参数为默认、另生成一份生产参数文件核对头部）。往返恢复项目/任务/消息/Agent/记忆/定时/附件字节/会话文件（内容与 mtime）；备份后的修改被撤销；密钥值与模型服务 API Key 解密为原值（同目录与全新数据目录两种）；错误密码、空密码、翻转一字节、中途截断、按记录边界截断、重排、末尾追加、魔数错误、版本 9、改头、非备份文件全部拒绝，且实时数据、暂存/待恢复目录与状态均不变；Chief 运行中 409；暂存后修改 409、可取消；安全副本存在且含原 worktrees；Alpha 的 worktree 从分支重建（含检查点文件，用户仓库 HEAD 与工作区不变），分支被删的 Beta 保持 `workspace_missing`（修订 409）；恢复后的 Chief 轮次续上原会话；全新数据目录中路径与会话头随目录改写（去掉改写后该断言失败，已验证），仍检出在原目录的分支被跳过；临时目录内所有文件与进程输出中不含密码（明文与 base64）。`npm test` 29/29（约 11 秒），两项类型检查、完整构建、43/43 路由、`smoke-task.cjs` 通过。真实界面端到端（临时脚本，临时 userData）：设置页创建备份（短密码被拒）→ 保存对话框落盘 → 备份后新建任务 → 界面选择文件、错误密码提示 → 正确密码 → 应用自动重启 → 重启后备份后的任务消失、Chief 续上会话、设置页显示「上次恢复」与安全副本路径。打包：`npm run package` 后 `packaged-smoke.mjs` 全部 PASS；包内应用用生产参数备份（约 0.6 s）、恢复、自动重启、重建 worktree、恢复后模型服务与会话可用，全部通过。

边界：备份期间如有轮次在写会话，文件按打开时的长度收入；恢复后被打断的轮次按原有逻辑标为 `executor_interrupted`。重建的 worktree 检出分支当前顶端；若分支在备份后被移动，结果记 `branchMoved`，但不重置分支。安全副本里的旧 worktree 只用于找回文件，其 `.git` 指向已被重新登记，不能作为 Git 工作树继续使用。安全副本不会自动清理。恢复到另一台电脑时，绑定仓库路径不存在的 Build 记为 `repository_missing`。上传与解包按顺序进行，无断点续传；超大备份的进度不显示百分比。

## 阶段 5：本机 macOS 打包（2026-11-01）

> 本节保留首次打包证据；当前包已包含后续队列、MCP 停止修复、关注与通知，最新包内验证见 11-02 专题。

用 electron-builder 26.17.0（开发依赖；原版 Todos.app 同样由 electron-builder 打包）生成 `release/mac-arm64/TaskHive.app`：`npm run package` 先完整构建，再从 TaskHive 自己的图标生成 `.icns`，打 arm64 目录包。仅供本机个人使用（REPLICATION-PLAN 规则 12）：ad-hoc 签名，不公证、不发布、不接入原版的自动更新；Bundle ID `local.taskhive.desktop`，不使用原版的 `dev.todos.desktop` 与 Todos 图标。

- 运行时只读包内 `out/`（main、preload、server、executor、renderer、next、next-app）与生产依赖；包内没有 `src/`。不用 asar：执行器子进程和 pi 需从真实路径加载 ESM 与 wasm。
- 生产模式的 Next 目录改为构建生成的 `out/next-app`（与 `src/server/next/next.config.mjs` 同配置，`distDir` 指向 `../next`）。Next 16 会在启动时校验 distDir 是否位于它向上查找锁文件得到的工作区根内；安装后的应用上方没有锁文件，校验失败（`InvalidDistDirError`）。服务端在生产模式下把 `NEXT_PRIVATE_OUTPUT_TRACE_ROOT` 固定为应用目录，与 Next standalone 服务的做法一致。
- 启动时端口被占用（通常是另一个 TaskHive 正在运行）时，错误提示改为说明原因与处理方法，不再只显示 `EADDRINUSE`。打包版与 `npm start` 共用数据目录与 4317 端口，同一时间只能运行一个。

验证：`codesign --verify --deep --strict` 通过（Signature=adhoc）。把 `.app` 复制到项目外的临时目录、用临时数据目录与独立端口启动，并用本地确定性模型端点验证：API 与前端页面可用、Chief 轮次经包内执行器与 pi 运行、规划进入 confirm、执行写入独立 worktree、合并落到绑定仓库、数据只写入指定目录，全部通过。用户真实数据目录下双击启动，约 1 秒就绪。`npm test` 28/28、43/43 路由复验通过。

边界：`spctl` 评估为 rejected（没有 Developer ID），在本机原位置双击可正常打开；移动后若系统提示无法验证开发者，需在「系统设置 → 隐私与安全性」允许一次。只验证了 macOS 13+ / Apple Silicon，未做 Intel、Windows、Linux 打包，也未做升级与卸载流程。包体约 1.1 GB（主要是 pi 与 Next 的依赖），未做裁剪。

## 历史记录：阶段 5 文档卡片与版本恢复初次接入（2026-11-01）

确认卡、输入卡和检查点回退按原版契约接通（契约与重建项见 API-CONTRACTS.md「确认卡与输入卡（阶段 5）」「检查点回退（阶段 5）」）。确认卡与输入卡复用问答卡的传输：服务端远程工具提出卡片并结束本轮，用户在卡片上决定，服务端执行并只记录一次，客户端把本地化结果作为下一条 Chief step 发出，对话继续。Chief 可以提议删除任务/Agent/密钥、新增或更换密钥值、修改团队名与章程；密钥值只经卡片进入加密存储。Build 可以从某一轮的开头消息或 plan/changes 的历史版本回退：对话、Build 自己的 worktree/分支和 pi 会话一起回到该检查点。

验证：`tests/integration/documents.test.mjs`（真实 pi、执行器 IPC、Git、SQLite，只有模型回复是脚本）。确认卡：提议不删除；非法 decision 400；两个并发确认一个 200 一个 409 `card_decided`，任务只删一次；取消保留任务；再次决定 409；之后有用户消息的卡 409 `card_expired`；轮次进行中 409 `run_active`；Chief 不能提议删除自己运行的 Agent；结果作为下一步发出后模型在新一轮读到。输入卡：模型传 value 被拒且不生成卡片；create 无值、超 64 KiB 400 且卡片保持未决；保存后解密等于输入值；update 留空保留原值、填写则更换；delete_secrets 卡删除；update_team 写团队名和 Chief 章程；取消不写；重启后未决卡仍可提交。明文值在数据目录所有文件（SQLite、WAL、pi 会话、密钥文件）、team SSE、全部模型请求、消息与文档中均不出现（并断言 SSE 确实捕获到了卡片事件）。回退：运行中 409；任务消息/未知 id 400；版本与消息不一致 409；Chief 主题 501；回到实现修订之前：worktree 文件与 HEAD 回到 changes v1、v2 文档删除、阶段 review、historyEpoch 1；下一轮发给模型的历史不含被删消息但保留原实现轮；按 plan v1 的 `restoreMessageId` 回退：阶段 confirm、changes 与 diffHash 清空、README 复原、计划会话只保留第一轮、再次确认后实现会话从空开始；用户仓库 HEAD/状态/分支、另一个 Build 的 HEAD 与文件不变；重启后历史与 epoch 保持，被打断的回退（脏 worktree + pendingRestore）在启动时完成；无效 checkpoint 两次 409 `restore_pending`、第三次放弃并写 `restore_failed`、新轮照常进行；完成后 409 `restore_task_completed`。`npm test` 28/28（约 10.5 秒）；根与 renderer 类型检查、完整构建、43/43 路由通过。`smoke-task.cjs` 新增界面验收：在 Chief 主题点确认卡「删除」后任务 404、显示「已删除。」与下一轮回复；在密钥卡输入值并保存，密钥出现、页面与会话中不含该值；在 Build 对话点回答气泡的恢复图标并确认，计划被撤回、问题卡重新打开、回答文字回到输入框。三次运行中两次通过，一次在既有的机器「接受新任务」开关步骤超时（本阶段未改动该页面，重跑通过）。

重建/偏差：卡片提出端（工具描述、条目形状、Chief 自身 Agent 护栏）、`restoreMessageId` 的算法、`pendingRestore.sessions` 每轨一个叶子、错误码 `card_decided`/`card_expired`/`restore_pending`/`invalid_restore_point` 为重建。原版延迟到下一轮在任意机器执行物理回退；本地立即在本机执行，失败才延后到下一轮入口，3 次后放弃。原版卡片为可折叠卡；本地是带边框的卡片，状态行与按钮相同，未拷贝 bundle 代码。

当时未实现：技能/连接/模型服务/主题删除确认卡与 Chief 主题回退，现已补齐；仍未实现其余 MCP/服务商/外部项目/GitHub/应用连接/反馈输入卡、Build 对话内的输入卡、Chief 代为回退，管理员限定在单用户版不适用。

## 阶段 5：本地 Git 导入与仓库浏览（2026-11-01）

新建项目第二步按原版 NewProjectForm（entry 模块 1145/1150）提供文件来源：「导入本地文件夹」（桌面端，经 bridge `localImport.pick` → `inspectFolder`）或「暂不关联仓库」。原版把文件夹推送到 Todos 托管仓库；本地没有托管 Git，改为原地关联：先 `POST /api/projects {provider:'platform',teamId,name}`，再 `POST /api/projects/:id/repository {localPath}`，不 init、不提交、不加 remote、不推送，页面逐条说明。非 Git 文件夹、无提交、未提交改动、detached HEAD 在创建前拦下并说明如何处理；关联失败时保留原版「项目已创建，但尚未关联」+ 重试/直接打开。项目文件页（1486/1487）、文件页（1430）、diff-preview 的仓库文件（1414）和设置页仓库/目标分支行（1514）显示真实 Git 数据。

验证：`tests/integration/repository.test.mjs`（真实临时仓库，无模型）覆盖：导入校验 `not_a_git_repository`/`repository_no_commits`（409）、子目录、相对路径、不存在路径；绑定后仓库无 remote、HEAD 不变、未提交修改仍在；branches（branchTodos、branchTimes、staleRef）、tree（叶子、大小、符号链接 mode、按分支/SHA、非法 ref 包括 `--output=`、`main:README.md`、`HEAD~1` 均 404）、commits（30 条一页、nextCursor 续页）；file 读已提交内容而非工作区，仓库内符号链接按提交解析，`..` 与控制字符 400，指向仓库外（绝对路径、`up -> ..`）403 `symlink_outside_repository`，目录 404，二进制 422，超 1 MB 413；preview-token + raw 原字节与类型、HTML 的 sandbox CSP、编码 `..%2F` 400、伪造/他项目/他团队/换绑后/过期 token 均 404；download 附件头；PATCH defaultBranch 只接受真实分支。`npm test` 27/27；两项类型检查、完整构建、43/43 路由、`smoke-task.cjs` 通过。另用临时 Electron 脚本验证 18 项：文件树、代码、Markdown/CSV/SVG 预览、历史、分支菜单、feature 分支、/file、diff-preview、设置、未关联状态，以及桩掉系统对话框后真实「选择文件夹 → 创建项目」得到 `provider:'local'` 的项目、脏文件夹禁用创建；无控制台错误。截图：`docs/screenshots/stage5-repository-{files-code,files-md,files-history,settings,new-project-picked}.png`。

修复：Next 的 catch-all 路由名为 `[...path]` 时会从 query 中删掉 `path`，`/file?path=`、`/download?path=`、已有的 `/api/documents/:id/diff/file?path=` 在应用内都拿不到参数（集成测试直连 handleApi 未暴露）。路由文件改名为 `pages/api/[...taskhiveRoute].ts`。

重建/偏差：raw token、preview-token 形状（`{token,expiresAt}`）、错误码、1 MB 文本上限（取原版全文件展开上限）、20000 条 tree 截断、30 条提交分页为重建值；token 存内存，15 分钟有效，重启失效。本地构建分支 `taskhive/<buildId>` 充当原版 `tds/conv-<id>`。未做：上传/Add files、分支同步、HTML 单文件打包下载（501）、语法高亮、Markdown 内相对链接/图片、xlsx/docx 预览（提供下载）、rail 拖拽调宽、「为什么托管」对比弹窗。通过输入路径绑定（设置页）仍允许脏仓库或 detached HEAD，与之前一致。项目主页已按 `provider` 显示关联状态：关联项目提供文件/任务标签，未关联项目显示仓库提示；设置页也提供「浏览文件」入口（本轮据代码修正文档，未新增 UI 验收）。

## 阶段 5：附件（2026-11-01）

Chief 消息、Build 对话（修订与 steer）和 todo spec（详情页编辑、新建任务弹窗）可以附加图片和文件，按原版契约（API-CONTRACTS.md「附件（阶段 5）」）。前端：回形针选择文件、粘贴、拖放，超过 10,000 字符的粘贴转为 `pasted-text.md`；图片按原版参数压缩（长边 1568、JPEG 0.75、300 KB 以内原样）；每条消息最多 5 个；上传中显示转圈的 56px 缩略图，上传未完成不能发送或保存；错误用原版 `chat.attachment_*` 提示。消息中用户气泡显示去掉标记的文字和附件条，Markdown 中的标记显示为内联附件链接；spec 按原版 splitAttachmentSegments 在原位置显示整宽图片或文档行，任务勾选序号跨段连续。图片打开深色看图层（保存、加载失败重试），其他文件打开查看器：Markdown、文本源码、PDF 框内预览，Office 显示原版「无法预览，请下载」并可下载。Agent 模型不支持图片时，输入框上方显示原版 `chat.model_no_image` 提示和两个入口。

验证：`tests/integration/attachments.test.mjs`（真实 pi、执行器 IPC、Git、SQLite，只有模型回复是脚本）覆盖：PNG 与以 octet-stream 上报的 .md 上传成功；.exe、伪造 PNG、非 UTF-8 文本 415；5 MB 以上图片 413 并带 `maxBytes`，6 MB 文档成功、21 MB 413；grant 形状与超限；非成员团队的上传和预览 404，`..` key 400；预览元数据、原始字节、下载头、文本的 sandbox CSP、跨 key 和伪造 token 403。支持图片的模型收到一个 `image_url` data URL（他队 key 的图片被丢弃并在清单中标为不可用），Chief 用 `attachment` 工具读到 md 正文；持久化消息保留原标记、不含清单；纯文本模型收到 pi 的占位文字、没有 base64。Build 轮中 Agent 用 pi `read` 从清单路径读到文档，副本在 worktree 外，提交里没有附件。删除主题后只被它引用的 key 消失，仍被其他主题引用的保留；reset + 删除 todo 后其 Build 的副本目录删除；未引用上传在 25 小时后被清扫，被引用的不会。`npm test` 27/27（约 12 秒，含其他区域并行改动）；根与 renderer 类型检查、完整构建、`smoke-task.cjs`、43/43 路由检查通过。另用临时 Electron 脚本经真实界面验证 14 项：粘贴图片出现缩略图、纯文本模型提示、发送后气泡显示文字与图片、存储正文带标记、模型收到占位、看图层可保存、spec 图片条与文档行、两侧任务框、文档查看器渲染 Markdown；无控制台错误。截图：`docs/screenshots/stage5-attachments-{composer,chat,viewer,spec,doc}.png`。

重建/偏差：原版编辑器把标记折叠成内联 chip；本地输入框是普通 TextInput，消息输入框把附件放在文字旁、发送时拼接（发出的正文形状相同），spec 编辑器里标记仍以原文显示，上方缩略图可删除。原版对象存储、上传 Worker 与签名 URL 改为本地目录和本进程 HMAC 读授权；grant 返回空 key，由 legacy 路由铸造。预览 `mode` 取值、错误码 `attachment_too_large`/`attachment_unsupported`、`Attachments:` 清单措辞和 `attachment` 工具的返回内容为按文档重建：原版工具返回下载 URL，本地直接返回内容或本地副本路径。

未实现：图片标注（画笔/箭头/裁剪）、Word/Excel/PowerPoint 渲染与 PDF 文本提取、CSV 表格视图、Markdown 大纲与查看器最大化、文档 chip 的桌面悬浮卡、存储用量统计（plan 仍报 0）、团队附件索引页。

## 阶段 5：记忆（2026-11-01）

Agent 记忆按原版契约接通（契约、存储与重建项见 API-CONTRACTS.md「Agent 记忆（阶段 5）」）。`save_memory`/`delete_memory`/`memories` 是服务端远程工具，与 Chief 工具同一 IPC 传输；规划、执行、修订、合并冲突轮和 Chief 轮都带这三个工具，并在追加系统提示中注入 `<memory>` 块（构建轮为本项目 + 团队级条目，Chief 为全部条目，超出 10,000 字符预算后降为仅标题行）。独立 AI 审核轮只注入、不给工具，保持只读工具集。上限与校验按原版常量：100 条、标题 80、内容 1200、每次 1–20 个 id。拒绝凭据形态，满 80% 附用量提示，并附重写频繁、状态快照、近似重复、IP/密钥路径四类提示。过期条目不列出、不注入，下次写入时清除。每轮的 `memoryOps` 汇总成一条 `memory_changed` 通知，Build 与 Chief 对话都显示，点击打开该 Agent 的记忆标签。Agent 页记忆标签和 Chief 设置记忆页实现了原版 AgentMemories 的列表、搜索、排序、范围标签、来源任务、版本切换、版本对比和编辑/删除；统计条与团队页卡片计数读真实的 memory-counts。

验证：`tests/integration/memory.test.mjs` 用本机确定性模型发出记忆工具调用，覆盖以下内容：保存后持久化并记录团队、Agent、来源；同一轮先建后删的条目在通知中抵消；凭据、超长标题、他队项目被拒；同一 Agent 下一轮的系统提示含两条记忆；以 Beta 运行的 Chief 读不到也删不了、改不了 Alpha 的条目，自己的保存产生通知；他队的计数与读取不可见；用户编辑生成新版本，旧版本可经 `?ref` 读回；`memory_credential`/`invalid_memory_title`/404/405；删除后计数下降；100 条时拒绝新建；仅标题行降级；整理提示只出现一次；过期条目不注入，并在保存时清除。根与 renderer 类型检查中本区域无错误；`npm test` 27/27（约 12 秒，与其他区域并行改动一起跑）。完整构建、`smoke-task.cjs` 与 43/43 路由检查通过；在 Electron 中实看了记忆标签、版本菜单、版本对比、编辑弹窗和团队页计数。

重建/偏差：原版把条目存为 `_agents` git 仓库中的文件、每次写入为一个 commit；本地改为存储行加版本行（随机 sha，每条最多 50 个版本），删除时连同版本一起删除。工具描述、`<memory>` 排版、结果措辞和提示阈值的细节为按文档重建。原版 Chief 的每小时整理唤醒改为在 Chief 的下一轮提示中附带。

未实现：历史分页、commit 中的会话引用、Claude Code 运行时的 MEMORY.md 说明（本地无外部运行时）、MCP/外部运行时的记忆工具。

## 阶段 5：定时（2026-11-01）

> 这是初次接入记录。后续已补 Chief 关注、持久队列与本地 schedule_failed 通知；下文的未实现项只描述当时范围，当前状态见文首。

定时规则按原版契约接通（契约与重建项见 API-CONTRACTS.md「定时（阶段 5）」）：`/api/schedules` 的增改删与原版错误码，四种周期按 owner 时区墙钟计算下次运行，服务端进程内每分钟扫描，经原版开始入口以 `triggerSource:'schedule'` 直接构建、停在 Review 等 owner。上一 Build 未完成时接管（停止旧轮、新建 Build），todo 已关闭记 `skipped_busy`，无 Agent、机器离线、本机满载分别记对应结果，固定机器离线记 `failed`。单次规则启动后自删。错过的周期不补跑，重启后过期规则只触发一次再重锚。Chief 新增原版 MCP 名称的 `schedules`/`schedule_todo`/`unschedule_todo`，与路由共用同一组函数；提示中加入用户时区与当前时间。定时页、编辑弹窗和结果圆点接真实数据，收到 `schedule`/`schedule_delete`（本地事件）时刷新；原版任务页没有定时入口，本地也不加。移除了 501 `schedule_runner_not_connected` 及其本地文案。

验证：`tests/integration/schedules.test.mjs` 注入时钟、不用真实计时器，覆盖校验错误（含 not_owner、schedule_limit、time_past、agent_not_in_team）、建/改/删与事件、纽约春季跳时与秋季回拨、触发产生 schedule Build 并停在 review、接管、关闭后 skipped_busy、单次重试与自删、机器离线的 skipped_offline 与固定机器 failed、重启后只触发一次，以及 Chief 三个工具（含编辑、过去时间、非 owner）。根与 renderer 类型检查、完整构建通过；`npm test` 23/23（约 9 秒）；`smoke-task.cjs` 与 43/43 路由检查通过；Electron 中实看定时页：四条规则的结果圆点（绿/琥珀/灰/空心）、跨时区下次时间与编辑弹窗正确。模型均为本机确定性端点。

未实现：定时失败的邮件与收件箱通知、Chief 定时后自动关注并回报、云端配额（本地以机器并发上限代替 `skipped_quota`）。

用户已确认（2026-11-01）三项重建决定：重启后过期的规则触发一次再按当前时间重锚、不堆积补跑；`skipped_quota` 以机器并发上限判断；Chief `schedule_todo` 带 `scheduleId` 时编辑已有规则。

## 阶段 5：技能、连接与密钥注入（2026-11-01）

> 这是初次接入记录。HTTP MCP/外部服务已在后续专题验收；普通 Chief 可按授权带连接，自动只读汇报不注入连接/附件等能力。Chief 资源列表 skills 已实现，按需技能加载仍未接入。

执行步骤现在带上 Agent 的授权，方式按原版 machine 的 runStep（machine-dist.js ~25120–25188），契约见 API-CONTRACTS.md「技能、连接与密钥注入」：

- 技能：Agent 的默认技能按步骤写入只读目录，经 pi 资源加载器出现在系统提示的技能列表（名称、说明、位置）；模型按位置读取 SKILL.md 与同目录文件。仓库内 `.pi/skills`、`.agents/skills` 同时加载，同名时团队技能优先。步骤结束删除目录。
- 连接（MCP）：用 pi 1.0.0 自带的 `@earendil-works/pi-mcp` 客户端连接 stdio/HTTP 服务器，工具以 `mcp__<slug>__<tool>` 直接暴露给模型；连接失败只少这组工具，不使步骤失败；步骤结束、停止、关闭时断开并结束 stdio 进程。
- 密钥：只给有 bash 的轮次（执行、修改、合并冲突），只进入 bash 子进程环境；提示里只列名称和说明。团队级 + 本项目级，同名项目级优先；`'*'` 或按 id 授权。
- 前端：密钥页说明改为实际行为；Agent 详情页说明可选工具（远程 shell、合并分支等）在本地只保存开关、不注入。

验证：新增 `tests/integration/capabilities.test.mjs`（真实 pi、执行器 IPC、Git、SQLite 和真实 stdio MCP 进程 `tests/integration/mcp-fixture.mjs`，只有模型回复是脚本）：
- 被授权技能的说明与位置进入系统提示，模型读到 SKILL.md 正文；未授权和其他团队的技能（强行写入授权也一样）不出现；仓库技能加载且同名被团队技能覆盖；无授权的 Agent 看到仓库版本。
- 被授权的 stdio 连接接通，模型调用 `mcp__fixture__echo` 得到结果；服务器拿到连接自身的 env，看不到执行器环境和密钥；未授权、其他团队、启动失败的连接没有工具且步骤成功；每轮结束后服务器进程已退出（Chief 轮重新启动后同样退出）。
- bash 看到 TEAM_TOKEN 和项目级覆盖后的 SHARED_URL，其他项目、其他团队的密钥未设置；按 id 只授权团队级 SHARED_URL 的 Agent 拿到团队值、没有 TEAM_TOKEN；Chief 轮带连接、不带密钥。探测命令只打印哈希，因此可以断言：模型请求、持久化消息和数据目录下的全部文件（SQLite、pi 会话、技能目录）中都没有任何密钥或连接凭据明文；步骤技能目录不残留。

结果：根与 renderer 类型检查、完整构建通过；`npm test` 24/24（含并行开发的定时任务测试），约 9 秒；`tests/e2e/smoke-task.cjs` 通过（它会按设计重写 docs/screenshots 下 5 张 phase4 截图）；`tests/e2e/smoke-routes.cjs` 43/43 通过（默认端口 4391 被其他 Electron 进程占用，用 `TASKHIVE_PORT=4397` 运行）。未调用真实厂商，未连接外部 MCP 服务器。

边界：HTTP 传输未有本地测试服务器覆盖（与 stdio 共用同一连接与工具代码，传输为 pi-mcp 的 StreamableHttpTransport）。Chief 没有 read 工具，按 pi 规则不显示技能列表；技能字段照常下发。不做输出脱敏（原版同样不做）。未实现：一键 OAuth 连接、按对话提及技能、`skills` 工具、可选工具授权（remote_shell 等）的实际工具。

## 历史记录：阶段 4：执行中途插话与测试套件修复（2026-11-01）

插话（steer）按原版 `/api/conversations/:id/steer`（entry 模块 1461）实现：运行中的消息进入队列，经执行器在当前工具调用结束后送入同一轮 pi 会话，按创建顺序送达；未送达可撤回，已送达撤回返回 410；带 `interrupt:true` 只中断正在运行的 bash 命令，不中止本轮；每个对话最多 20 条待送达；本轮结束或被停止时，未送达的消息标记为 `held`（原因 `turn_ended`/`run_cancelled`）并保留在托盘，不会丢失。

本轮排查修复：

- `npm test` 在整套运行时卡住十余分钟、6 项失败。根因是 `tests/integration/steering.test.mjs` 本身：等待运行中命令时返回布尔值而非运行记录（后续 runId 断言全部失败）；关闭事件流时对已加锁的 body 调用 `cancel()` 失败，读循环一直等服务端心跳，断言失败后测试进程无法退出，拖住同时运行的其他文件；期望 410 的请求用了只接受 2xx 的辅助函数；Chief 部分按 2 条上限断言，而服务端上限为 20，且 pi 会在下一次模型请求时取走插话，纯文本轮次中队列攒不满。Chief 部分改为验证停止后每条消息要么已送达、要么为 held。
- 服务端缺陷：一轮结束后先等临时检出（审核/合并的私有工作树）清理完才释放运行位，期间 Build 已显示结束，但立即发起下一次审核会得到 409 `run_active`。改为结果持久化后立即释放运行位，清理仍在 `settling` 中完成，关闭应用时照常等待。审核检出按轮次独立目录，不会冲突。
- 删除服务端与测试中残留的调试输出。
- 原版文案表：此前向 `lib/locales/*.json` 加入的 3 条 `chat.steer_*` 自写文案移至 `lib/i18n-local.ts`，四份原版文案表恢复为与提取结果逐字一致（SHA-256 与 DESKTOP.md 一致）。

验证：根与 renderer 类型检查、生产构建通过；`npm test` 22/22，连续 3 次整套运行均通过，每次约 8 秒；`tests/e2e/smoke-task.cjs` 通过（本机登记、任务/审核/冲突、问答卡、Chief 卡片、接单开关、移除与重新登记）；43/43 路由检查通过。未调用真实厂商。

## 历史记录：阶段 4：问答卡（2026-10-31）

已完成任务计划/执行与 Chief 的 ask_user 问答卡：1–3 题、单选/多选、可选说明与其他自填；提问结束本轮，用户回答开启下一轮。只提问不创建计划，回答后仍需原有计划确认/变更审阅。已回答即时收起，可展开查看只读选择；问题与已提交答案持久化。

- 服务端按步骤作用域创建 immutable question 文档，补齐模型漏写的引用；答案由服务端根据原问题重建，不信任客户端的 Q/A 文本。题数、选项、重复标签、单选/多选和自填内容均校验；回答记录与下一轮接受在同一事务内。模型或机器不满足时保留未答状态，重复/跨会话/旧 Build/撤回卡片拒绝。
- Chief 可撤回本主题未回答卡片，原文保留并显示原因。重启修复缺失的卡片引用，不自动生成计划或回复。被中断的规划按卡片自己的计划轨继续，避免意外变为可写执行轮。
- 原文案表、pi SDK、remote tools、对话流、SQLite 与 Git 都直接复用；未新增运行依赖。独立审核/合并冲突轮、跨主题代答、问答通知与 restore 回卷不在本轮。

验证：根与 renderer 类型检查、生产构建通过；npm test 21/21。新增 tests/integration/questions.test.mjs，真实 pi + IPC + HTTP + SQLite + Git，覆盖问答停轮、首轮无计划/禁止确认、模型遗漏引用兜底、同一批次后续 write 被阻止、单选/多选/自填、非法答案、接受前机器失效、并发重复提交仅一轮、服务端规范化、计划/代码继续、重启、旧 Build、Chief 回答/撤回/跨主题与跨团队拒绝、缺失消息引用恢复与主题删除清理。

Electron 完整任务流程通过：真实选择选项、自填、提交、已回答折叠/展开只读、刷新后记录保留、生成计划，页内跳转保留未提交草稿；Chief 同样能回答并继续。机器、计划、审核、合并冲突等原有桌面验收继续通过，零 console error。43/43 路由渲染检查通过，零错误边界和 API 请求失败。截图 docs/screenshots/phase4-question-card.png。未调用真实厂商；测试模型只控制回复，执行器、工具、文件和界面交互真实运行。

阶段 4 剩余：执行中途插话（已于上节完成）。

## 历史记录：阶段 4：本地机器登记（2026-10-31）

已完成本机登记到单一团队、稳定设备身份、名称修改、真实 fork 在线状态/错误/运行数量、硬件采样、活动任务、接单开关、移除/重新登记与重启连接。列表与详情使用真实数据；桌面 getState/onState、任务启动、独立审核、Chief 选择和 Chief run_builds 都已接到同一机器检查。

- 在线需执行器真实 IPC ready，不能靠保存一条机器记录冒充。没有登记时保留原本机工作流；登记后即使自动选择也检查团队、在线、接单与容量。不提供队列，容量超限明确拒绝。接单关闭让当前轮次完成，但阻止新轮次与审核自动修订。
- 移除/忘记在 queued/运行期间返回 machine_busy；空闲时清空登记与 Chief 选择，保留任务文件、分支和历史。重新登记生成新 machineId，deviceId 保持稳定，旧凭据失效。凭据加密存储、列表和状态不返回凭据。
- 退出沿用原执行器的中止与工具清理；再次启动只恢复机器连接，不续跑失败任务。执行器崩溃转离线，需启动后再继续操作。CPU/内存/磁盘来自本机采样，未知不填假数。

验证：根与 renderer 类型检查、生产构建通过；`npm test` 20/20。新增 tests/integration/machines.test.mjs：真实 pi/Git/SQLite/HTTP/IPC，覆盖未登记、错误设备与跨源拒绝、登记幂等、凭据加密/失效、启动失败、真实握手、团队隔离、改名/策略验证、容量（含 Chief 占用）、任务与审核机器记录、真实执行器 SIGKILL 后离线与失败记录、重启连接、移除保留产物。原有未登记任务/审核/合并集成测试继续通过。并行负载下曾有旧的仓库重绑测试在固定约 2 秒等待处失败；给 Git 包装器注入 3 秒延迟可稳定复现，同条件下修复后通过。现等待真实同步标记（10 秒截止）并在清理前收回绑定请求，避免超时后遗留请求；临时注入已移除，仓库重绑仍按原接口和 409 断言验证。另修正旧审核测试的等待条件：它曾在读取 Build 后、读取 Todo 前遇到自动修订完成，拿旧 Build 快照断言新版文档；现在需该快照内所有轮次结束才继续，保留原产物断言。

Electron 完整验收通过：机器页添加本机、桥接状态为 running、改名、启动弹窗显式选择机器、计划/执行/审核/合并正常；审核流式期间机器页显示运行 1 个轮次与对应任务；切回任务可停止并继续审核；接单开关保存、移除与重新登记成功。43/43 路由检查通过，零错误边界、renderer console error 或 API 请求失败。截图 docs/screenshots/phase4-local-machine.png。未调用真实厂商；模型端点本地可控，工具与桌面操作真实执行。

边界：仅管理当前应用数据目录下的这台电脑；没有云机器、网络注册、外部 tds 常驻守护、SSH/远程 shell 或桌面控制。未改原版 ~/.tds；takeOver 仅启动当前应用内执行器，不停止外部守护。硬件采样目前只在 macOS 验证，正式安装包和跨平台行为仍未验收。

## 历史记录：阶段 4：合并时自动解决冲突（2026-10-31）

已完成：无冲突直接合并；真冲突交给原执行 Agent，在私有工作树解决。服务端依据 Git 索引、冲突标记和提交关系判定成功，更新任务分支与新版 changes 文档，返回 review。默认分支仍保持原样，用户查看新的 Diff 并再次确认后才合并、完成。

- 失败可 retry；取消默认保留私有现场，丢弃只移除本次私有工作树，不影响原任务文件。锚点不再匹配时保留旧现场、另建检出。成功清理临时资源。
- 处理中目标分支前进会在下次确认重新预检；默认分支未提交改动仍阻止落地。持久化预检预约与候选提交，覆盖 Git 与 SQLite 之间中断的恢复；中断保留失败记录，不把原任务分支或默认分支伪装成成功。
- UI 显示“正在解决合并冲突”，结束明确提示检查新 Diff 后再次确认；合并返回异步 runId 时不再提示“合并后自动完成”。

验证：根与 renderer 类型检查、生产构建通过；`npm test` 19/19。新增 `tests/integration/merge-resolution.test.mjs`，真实 Git + pi + SQLite + API，覆盖成功与第二次确认、过期文档拒绝、虚假 clean 声明、已暂存或自行提交但保留冲突标记、文件已写但索引未解决、模型失败重试、停止保留/丢弃、有效现场复用、目标中途前进、关闭重启及候选提交/数据库登记间隙恢复。原任务集成测试同步改为验证异步冲突轮次。Electron 完整任务流程通过：界面真实触发冲突、观察流式状态、确认新版 Diff 和人工关口、再次确认后合并；零 console error。43/43 路由渲染通过，零错误边界、console error 与 API 请求失败。截图 `docs/screenshots/phase4-merge-resolution.png`。

范围：模型使用确定性本机测试端点，未调用真实厂商；文件、Git、pi 工具、IPC、SSE、数据库和桌面 UI 均真实执行。补查发现过模型自行提交后以 HEAD 为基准漏检冲突标记的问题，已改为与固定目标 SHA 比较并补充回归用例，旧实现用例失败。未声称真实模型能正确理解任意冲突的业务意图；Git 校验只证明结构可合并，仍保留人工审核。当时尚未接通推送、Chief 的 merge 工具或机器选择；本机选择已在上节补齐。

## 历史记录：阶段 4：独立 AI 审核（2026-10-31）

已接通任务页与 Chief 的 AI 审核，沿用原版接口和对话结构（本地原文 `../todos/web-remote/llms-full.txt` 的 AI review 章节及 types:1365、3525、4002）：

- 在 confirm 审核计划，在 review 审核代码；选择审核 Agent 和可选附言（800 字符），接口可带本轮思考档位。开始时校验本团队 Agent、模型、产物身份和后续生产 Agent 配置；无产物、错误阶段、过期版本、跨团队审核者或指定不存在的机器均明确拒绝。
- 审核轮次是 `plan_review` / `implement_review`，Todo 进入 `plan_reviewing` / `implement_reviewing`。服务端为被审核文档固定的 commit 创建独立 detached worktree，用只读 read/grep/find/ls 工具和全新、不持久化的 pi 会话。上下文包含任务、文档/真实 Diff 和当前任务对话。审核者不获得 Chief 团队工具，不编辑文件、不确认、不合并。轮次结束/停止清理临时检出和上下文文件。
- 审核意见以审核者身份进入原任务对话；成功后自动交给原规划/执行 Agent 跑一次对应 revision，随后停回 confirm/review。审核成功不表示任务已被批准或完成。不会自动连续审核；Chief 同一轮会话对同一 Todo 最多请求一次，新的轮次需用户继续要求。
- 模型报错、空输出、输出截断或准备失败不触发自动修订，停回原人工关口，并保存失败轮次/错误供重试。停止保留部分意见，不触发修订，也不丢弃生产工作树的修改。retry 对失败的审核重新请求同一审核者。审核中重启标记该轮失败、恢复人工关口、清理遗留的审核检出，不把生产分支做 checkpoint；reset 不会被迟到的审核结果重新创建 Build。
- 前端保留原版审核选择器，补齐审核中身份/状态、附言展开、审核消息标记和关口上的失败审核重试。停止审核时不显示“丢弃本轮修改”。Chief 新增原名 `run_review`，按 ID 或唯一精确名称找审核者，复用同一执行入口与团队权限检查。

验证：根和 renderer 类型检查、生产构建通过；`npm test` 18/18。新增 `tests/integration/reviews.test.mjs`，真实 fork pi + 临时 Git + 确定性本地模型：确认只读工具、临时会话无前文、读取固定产物上下文、独立检出、原目录与生产分支未被审核修改、意见入库、两条轨道自动修订、取消、报错重试、重启、重置与资源清理；扩展 Chief 工具测试实际请求 `run_review` 并检查审核与修订成功。43/43 页面渲染、API 与截图检查通过。桌面完整流程通过实际选择独立审核者、生成意见、自动修改、最终合并。补充桌面检查已通过：流式中显示独立审核者身份和“AI 审核进行中”，停止对话框不显示丢弃修改选项，取消后生产文件保持原值，再次审核后正常修订并合并；附言可展开查看。截图 `docs/screenshots/phase4-ai-review-live.png`。

范围：未调用真实厂商，测试模型只控制回答，Git/文件/执行器/IPC/SSE/数据库/UI 均为真实实现。当前审核只开放读取工具，尚不支持原版“审核者执行测试命令”的增强能力；Diff 的省略项会明确提供给审核者，不能把有省略的审核声称为覆盖全部文件。未实现生产 Agent 自身调用 run_review、Chief 关注/定时唤醒；审核的本机选择已在上节补齐。这些边界不以工具返回成功掩盖。

阶段 4 其余主要工作：执行中途插话。

## 历史记录：Chief 团队工具（2026-10-31）

Chief 现在可以通过服务端工具读写本团队的工作区，机制按原版 remote tools：工具定义随步骤下发，执行器注册为 pi 自定义工具，每次调用经 IPC 回到服务端执行（详见 API-CONTRACTS.md §4）。已接入：`projects`、`todos`、`agents`、`conversation`、`create_todo`、`update_todo`、`run_builds`、`confirm_builds`、`cancel_builds`、`message_todo`、`complete_todos`、`close_todos`、`reopen_todos`。工具名和参数来自原版 MCP 工具表与 types 注释，描述与结果文字为重建。业务规则复用 UI 路由的函数（建/改 todo 抽到 `src/server/todos.ts`），所以团队流事件与界面操作一致。

验证：

- `tests/integration/chief-tools.test.mjs`：真实 Chief 轮次（fork 执行器 + pi），确定性本地假端点按脚本发出工具调用，Build 轮次用 `task-model.mjs` 和临时 Git 仓库。断言：工具以原名进入模型请求，Chief 没有编码工具；`projects` 结果带项目标记，`/messages` 解析出项目 chip；`create_todo` 持久化、团队流有 `todo` 事件、`createdBy`/`sourceBuildId` 为 Chief，重复建立返回原 todo；`run_builds` 按 `@名称` 找到 Agent，Build `triggerSource:'chief'`，首条消息 `triggerBy:'chief'`，团队流有该 Build；`confirm_builds` 写入 `plan_confirmed{…agent,agentId}` 并进入 review；`conversation` 读回计划、轮次与记录；`complete_todos` 完成；`withChecklist:true` 返回 `NOTHING STARTED` 且不新建 Build；`cancel_builds` 停止规划轮，`cancelledBy{agent:true}`，todo 停在 confirm；另一团队的 todo 读、关、改都返回“不在本团队”且数据不变，回复里指向它的标记不会解析成 chip。
- 前端：一次性 Electron 脚本（未入库，临时数据目录、本地假端点）经真实界面跑一轮 Chief 工具调用：流式时显示转圈、耗时和 tracePreview，展开为 `$ projects` / `$ create_todo …` 列表；结束后回复中的 todo 和项目标记显示为 chip，并显示「完成 1s」；零 console error。截图：`docs/screenshots/phase4-chief-tools-{live,blocks,chips}.png`。
- `npm run typecheck`、`npm run typecheck:renderer`、`node scripts/build.mjs`、`npm test` 17/17、`tests/e2e/smoke-task.cjs`、`tests/e2e/smoke-routes.cjs` 43/43 均通过。一次 `npm test` 运行中出现过 1 项失败，未保存输出；之后连续 15 次（含并行加压）未能复现，已把新测试中对团队流事件的断言改为等待。

边界：未调用真实厂商；模型行为由测试端点决定，真实模型是否遵守提示中的“先问再运行”等规则未验证。独立审核与 run_review 后续接通（见上）。未实现：合并工具、定时、GitHub、密钥/连接、机器选择、关注与定时唤醒、问答卡、主题简报、增量读取游标、运行中插话、chip 悬停卡片。

## 历史记录：里程碑 2 代码审查修复（2026-10-31）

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

## 历史记录：阶段 4 里程碑 2 对齐原版（2026-10-31）

里程碑 2 原先使用自定义接口与自写文案，本轮按原版契约重做（API-CONTRACTS.md §3）：

- 服务端：`POST /api/projects/:p/builds` → `{buildIds}`；`POST /api/builds/:b/steps` 的 `confirm` / `revision{side}` / `retry`（此时 review 尚未接通，后续见独立 AI 审核一节）；`DELETE /api/builds/:b/steps[?discard=1]`；`POST /api/builds/:b/merge`；`/api/todos/:id/{complete,reset,uncomplete,reopen,close}`；Build 与 Document 按原版字段，`/api/documents/:id/{versions,diff,diff/file}` 返回原版 DiffResponse；计划轮消息以 `[plan](doc:id)` 结尾；`build` 团队事件带递增 `v`/`seq`。旧的 `/api/todos/:id/start|confirm|changes|revise-plan|stop` 与 `/api/builds/:id/diff|events` 已删除。
- 合并（本地落地）：只合并被审阅的变更版本；快进或 `git merge-tree` 生成合并提交；冲突、默认分支在用户目录有未提交改动、用户 HEAD 已移动时拒绝（409）且不改动任何工作树。此为早期验收记录；合并轮自动解决冲突已在上节补齐。
- 前端：任务详情按原版模块 1612/1614/1615/1624 重做（主按钮状态机、执行对话、产物面板 计划/变更与版本对比、启动面板、停止含丢弃、完成含合并、运行历史、AI 审核控件），文档页与 Diff 预览按 1422/1414，看板卡片操作按 1449，全部使用原版文案；`components/todo/TodoExecution.tsx`、`ExecutionDiff.tsx` 及自写 `execution_*` 文案已删除。
- 验证：`npm test` 16/16；`tests/e2e/smoke-task.cjs`（真实 Electron + pi + 临时 Git 仓库）通过：绑定 → 先做规划 → 计划卡片/面板 → 修订并对比版本 → 文档页 → 确认 → 变更 Diff → 请求修改 → 当时的 AI 审核未接通提示 → 运行历史 → 完成并合并 → 重跑并查看过往运行；`test:routes` 43/43；桌面壳冒烟与 Chief 对话交互脚本通过。模型仍为本地确定性测试端点，尚未用真实厂商验证。
- 已知未做：问答卡/确认卡（`/decision`）、steer、版本恢复、验证清单（开启返回 501）、Diff 搜索与高亮、启动面板的思考档位/预设/机器选择、worktree 清理入口。

## 历史记录：阶段 4 里程碑 2：单个 Todo 真实执行闭环（2026-10-31，接口已于上节对齐原版）

已实现：本机 Git 根目录绑定、每次 start 的独立 worktree/分支、规划与执行 Agent 选择、只读规划和计划文档、显式确认后运行 pi 编码工具、会话流/工具日志、真实 Git Diff 与每步快照、继续修改、停止、失败后新建一次运行、标记完成。Todo/Build/消息/文档/用量写入 SQLite，任务阶段经团队 SSE 更新。实现与接口分别见 `src/server/{taskRuns,workspace}.ts`、API-CONTRACTS.md §3。

初次里程碑验收（修复后的复验见上）：

- `npm run typecheck`、`npm run typecheck:renderer`、`npm run build` 均通过。
- `npm test`：13 项全部通过。新增 `tests/integration/tasks.test.mjs`：启动真实 pi 子进程与临时 Git 仓库，模型使用本机确定性 OpenAI 兼容测试端点。实际调用 read/edit/write/bash，检查只读计划工具、确认前不写文件、确认后写入、已跟踪及未跟踪文件 Diff、继续修改和前次 Diff 快照、文档/消息/用量、重复启动/确认与错误阶段 409、运行中删除拒绝、模型 400 后失败状态、规划及执行中停止并保留部分回复和文件、原目录未提交内容/HEAD 不变。
- 中断恢复验证：在真实执行器已写文件但还在流式输出时停止子进程、关闭并重开 SQLite，再运行与生产启动相同的恢复函数；断言步骤和任务标记失败、实际文件与 Diff 被恢复，随后能创建新工作树重新规划。不是把中断任务自动标为成功，也不自动续跑。
- `tests/e2e/smoke-task.cjs`：真实 Electron + 生产 Expo 页面 + Next API + fork pi，界面完成「输入路径绑定仓库 → 生成计划 → 打开计划文档 → 确认执行 → 查看真实 Diff/独立 Diff 页面 → 工具日志 → 填写修改意见 → 查看旧快照并返回新 Diff → 完成」。无 renderer console error，实际核对工作树文件和原仓库不变。可重复运行 `npm run test:task`。截图：`docs/screenshots/phase4-milestone2-task.png`。
- `tests/e2e/smoke-routes.cjs`：43/43 页面 OK，零 console error、零 API ≥400；文档路由使用明确的持久化测试文档。桌面壳冒烟验证桥接存在、标题栏 inset 44px、首页和四列看板渲染、正常退出。

该里程碑验收没有调用真实厂商：当时默认桌面数据中的 provider 和 Agent 数量均为 0（只读取计数，未改写用户配置）。本地测试端点仅控制模型回复，Git、pi 会话、工具、文件、IPC、SSE、数据库与界面为真实实现。真实厂商的认证、配额和网关兼容性需用户配置后验证，不能把上述测试声称为厂商连通验收。

当时的使用流程（当前流程见 README）：先在「模型服务」和 Agent 设置中配置可用模型；在项目设置绑定已有至少一条提交的本机 Git 根目录；创建 Todo 并选执行 Agent（规划默认复用执行 Agent）；打开任务详情点「生成计划」，阅读后点「确认计划并执行」；检查 Diff 后继续修改或标记完成。完成保留分支与工作树，没有合并/推送。Git worktree 提供文件隔离；编码工具仍按当前本机用户权限运行。

当时范围（后续已扩展，见当前状态）：每个 Todo 手工启动且需计划确认。首轮失败可新建一次运行，先前工作树与历史保留。Chief 团队工具、机器登记、批量排队、自动重试、合并/推送、远程仓库导入、完整仓库文件浏览、MCP/技能注入和定时执行不在本里程碑。删除任务不会清理保留的 worktree/分支；后续再提供明确的清理入口。计划和变更文档为真实产物，问答卡尚未实现。

## 历史验证：审查修复轮

- `npm run typecheck`、`npm run typecheck:renderer`：通过。
- `npm run build`：通过（esbuild main/preload/server、`expo export` 到 `out/renderer`、`next build`）。
- `npm run test`：11 项通过。新增覆盖：看板含 7 天内已完成任务、按标题/#编号搜索、标签改名/删除并从任务移除、close/reopen/uncomplete 阶段校验（409 `todo_phase_conflict`）、删除技能后 Agent 仍可保存、服务商 ID 格式/重复/模型必填、kind/providerId 不可改、模型目录按 pi 规则给出 `supportedThinkingLevels`、MCP 凭据按键合并、todo `ownerId` 校验等。
- `npm run test:routes`：43/43 OK，无 console error、无 `/api/` ≥400；`/account`、`/api-keys` 重定向到 `/settings?tab=…`，`/chat`、`/inbox` 重定向到 `/`，`/resources/mcp-servers` 重定向到 `/resources/connections`（均按原版模块）。
- `test:e2e`（`TASKHIVE_USER_DATA`/`TASKHIVE_PORT` 指向临时目录与 4394 端口，避开常驻开发实例的单实例锁）：桥接存在、标题栏 inset 44px、工作台渲染原版落地页与四列看板、machine 为 idle。
- 交互抽查（临时 Electron 脚本，未入库）：无项目时按 N 打开新建任务弹窗且不再循环请求 `/api/projects`；新主题首次发送只创建一个主题并显示本地“执行运行时尚未接通”提示；`tds.locale=en` 后界面使用原版英文文案；`tds-theme=dark` 生效为 `.dark`；新建任务经 SSE 实时出现在看板。
- SSE 重连（临时 node 脚本）：超时断流后 300ms 重连并合成 `reconnect`；重复 seq 丢弃，跳号触发重新同步。

## 历史记录：阶段 4 里程碑 1：Chief 对话接通真实模型（2026-10-31）

- 架构：本地服务端（`src/server/runs.ts`）按原版云端服务器的角色组装一步（Agent 的模型、团队服务商配置及仅本步解密的 Key、提示、工具），fork 本地执行器 `out/executor/index.js`；执行器以原版 machine 的方式内嵌 pi（`@earendil-works/pi-coding-agent@1.0.0`），经 IPC 回传帧与结果。pi 目录指向数据目录下 `pi/`，`PI_OFFLINE`/`PI_SKIP_VERSION_CHECK`/`PI_TELEMETRY=0`，Key 不落盘；`~/.pi` 未被写入（已核对）。
- 契约：发送、停止、消息列表、会话流事件、线程标题/状态更新均按原版形状（见 API-CONTRACTS.md §4）。会话按线程持久化 pi session，第二轮会带上前文。用量按调用写入，`/runtime-usage/tokens` 返回真实合计与按模型分布。
- 前端：`lib/conversation.ts` 订阅会话流（流式文本、工具/阶段/重试提示、乐观用户消息、停止）；ChatView 按原版改为红色 StopIcon + `rounded-lg` 发送按钮，助手回复用 Markdown 渲染，出错/被截断/已停止按原版文案标注。
- 验证：`npm test` 12 项通过，其中 `tests/integration/runs.test.mjs` 用本地假 OpenAI 兼容端点跑真实 pi：断言 Bearer 头与模型 ID、`step_start→delta→state` 顺序、消息持久化与线程标题、用量、停止后保留部分回复并标记 `cancelled`。Electron 内临时脚本（未入库）经界面发送：流式中出现部分文本与停止按钮、结束后回复完整渲染且已持久化、侧栏主题获得标题、第二轮请求携带前文。`test:routes` 43/43。
- 当时尚未实现（后续进展见当前状态）：Chief 的团队工具（建任务、运行任务等，原版为服务端远程工具）、steer/插话、附件、问答卡、压缩模型的实际使用；任务闭环在后续里程碑 2 完成（见上）。

## 历史记录：前端审查修复（2026-10-31）

对照原版 bundle 的逐页审查发现的问题已按区域修复（外壳/工作台、任务与项目、Chief 与定时、设置与团队、资源）。要点：

- 基础设施：原版四语文案表（en/zh/zh-TW/ja，`lib/locales`，来源见 DESKTOP.md）与 `tds.locale` 语言切换；原版错误码映射（`lib/apiErrors.ts`）与 toast；SSE 按原版重连/退避/前台恢复与 seq 校验；双主题（默认浅色，切换 `.light/.dark`、调用桥接 `setTheme`，CSS 补 `prefers-color-scheme` 回退）；localStorage 访问统一防护；阶段文案、相对时间、思考档位改为原版语义。
- 外壳：主题选中态共享（与 `?id=` 双向同步）、新主题为草稿态（首次发送才创建并复用空主题）、会话头菜单（大总管设置/重命名/复制链接/删除，删除前查关注、409 提示）、原版落地页、全局搜索（⌘K/⌘P/⌘J）与快捷键、可折叠/拖宽侧栏与窄屏抽屉、无团队跳转 `/team/new`、桌面 `onNavigate`、看板列/卡片样式与筛选、窄屏分页。
- 任务与项目：标题+规格同时编辑且失败不丢稿、删除/复制/标签/指派、Markdown 规格与勾选项、原版 `filterTodos` 默认隐藏已完成/已关闭、筛选/排序/列表网格/批量操作、置顶、项目设置“基本信息/标签”。
- Chief 与定时：思考档位来自模型（空值为“默认”=null）、模型/压缩模型选择、换 Agent 确认、`?tab=`；定时行用服务端 `todo` 字段，点击编辑，表单按原版字段与 `error_time_past`。
- 设置与团队：单页六标签、四语言选择、原版通知偏好键、API 密钥 Git 权限、团队页只列 Agent、团队设置四标签与头像风格。
- 资源：自定义服务商可手动添加模型、前后端一致的服务商校验、Bearer 开关、批量导入覆盖同名技能并逐项报告、MCP slug 与键值式请求头/环境变量、团队密钥与工具权限、技能搜索/排序/更新。

已知偏差（本轮未补齐）：

- 当时 Markdown 由自写子集渲染器 `components/todo/SpecMarkdown.tsx` 承担；原版用 `react-native-marked` + `marked`，bundle 中未带版本号，当时未安装；后续已改用同库。
- 当时生成式头像：原版用 DiceBear 按 `avatarStyle` 生成，bundle 中同样无版本号；本地以底色+首字母代替，头像风格选择会保存但不改变图案；后续已接入 DiceBear。
- 原版的 MCP 入口条、用户菜单、项目双击改名、批量“完成/设负责人”、看板拖拽、RuntimePicker 未做；当时依赖执行器的按钮不渲染；里程碑 2 已在任务详情增加生成计划、确认、停止、继续修改和完成，批量开始与合并仍未实现。
- 未做与原版的逐页截图并排复核（本轮以代码对照 + 自动化渲染/交互检查为准）。

## 历史记录：全站覆盖与代码规范审计（2026-10-31，2a 收官后）

- 覆盖：43/43 路由全部为真实页面（自动化清单核对），无占位页残留；`PageShell` 的 phase 占位分支已随最后占位页移除（死代码清理）。
- 发现并修复 1 个真 bug：todo 详情相位圆点 `PHASE_BG[phaseDotClass(…)]` 以完整类名为键查色表恒为 undefined（圆点隐形）——改为直接使用 `phaseDotClass`。
- 死代码清理：以 `tsc --noUnusedLocals --noUnusedParameters` 全量扫描，移除 10 处未用导入/变量/参数；现在 strict + noUnused 双检全绿（该检查未设为默认，仅作审计手段）。
- 规范化：相位中文标签收敛到 `lib/phase.ts` 单一定义（原先内联在 todo 详情）；`SplitPane` 移除未用导出；project 页内联的 TextInput 辅助组件并入标准导入；`lib/i18n.ts` 头部写明文案策略（共享界面走 t() 双语字典，页面级中文文案为原版产品文案、保留内联）。
- 结构健康度：无重复定义（PHASE_LABEL/PHASE_BG 等唯一化）；最大页面文件 225 行（providers 表单页），其余均 <230 行；import 深度经脚本统一。
- 复验：`build`、`test:routes` 43/43（个别 WARN 为测试框架自注明的 GPU 截图偶发失败 `[screenshot] UnknownVizError`，页面节点数正常，非应用缺陷）、`test` 8/8。

## 历史记录：阶段 D 实现记录（2026-10-31）

- Chief 对话 `ChatView`（工作台左栏与 /chat 共用）：真实会话头（标题/重命名 ✎/删除 ✕/折叠）、消息列表（GET /api/conversations/:id/messages，真实空态）、composer——发送执行真实 POST，服务端 501 runtime_not_connected 如实展示，不伪造回复。
- 侧栏会话区真实化：激活高亮（?id=）、悬停重命名/删除（含原版警示文案「将永久删除该主题的消息与会话文件…」）、新建即真实 POST。
- `/chief/settings`：按原版对照重排为标签页（Agent / 章程 / 记忆 / 关注与提醒）+ 压缩模型区；Agent 绑定（含思考强度）与章程为真实写操作；记忆/关注为诚实空态（数据随执行闭环产生）。
- `/schedules`：空态按原版居中布局（时钟图标 + 尚无定时 + 简介 + 新建按钮 + 大总管提示行）；列表/删除为真实接口；新建执行真实 POST 并展示服务端的 schedule_runner_not_connected 拒绝（不保存不会运行的规则）。
- `/document/[docId]`、`/diff-preview`：诚实空态（文档与 diff 是执行产物；diff 解析引擎已在 packages/core/src/diff.ts 恢复，待真实构建数据）。
- 对照记录：大总管设置与定时页双端截图对照（phase-d-*.png）；原版大总管设置为四标签页+压缩模型，本地已同构；定时页空态居中+提示行已同构。已知偏差：composer 暂无语音/附件/@ 图标（均依赖运行时）。
- 验证：`typecheck`×2、`build`、`test:routes` 43/43（0 FAIL 0 WARN）、`test` 8/8、`test:e2e`（注意：需先停掉常驻开发实例，否则单实例锁会让测试实例空转退出——已按此流程复跑通过）。

## 历史记录：阶段 C 实现记录（2026-10-31）

- 工作台 `/`：SplitPane 复刻 ChiefBoardSplit（Chief 对话左、看板右、可拖拽分割条、可折叠、比例与折叠态存原版键 `tds.chat-board-ratio/-chat-folded`）；看板四列复用恢复的 `groupProgressColumns`（core/progress），列/卡几何按原版实测逐项对齐（列宽 280、surface-secondary 底、radius 12、内边距 9、列距 12、表头 12px/500；卡片 262 宽、pad 10×12、radius 8、浅色纯白 `--card` 新增 token、标题 14/500、meta 10/400）；数据 `GET /api/teams/:id/progress` + SSE `todo/todo_delete/reconnect` 实时更新（400ms 去抖重载）。
- `/todo/[id]`：按原版文档式布局重排（面包屑 → 大标题 → 阶段徽章/#seq/负责人/规划/执行 内联元信息行 → 规格说明（空态「尚无描述」+ 创建时间戳）→ 运行历史空态）；标题/规格编辑、关闭/重开为真实写操作。
- `/project/[id]`：按原版重排（仓库横幅的本地语义版、搜索行、圆形勾选框行式列表 + 负责人 + 时间）；搜索复用恢复的 `todoSearchMatcher`；勾选框如实反映 done/closed，勾选完成属执行闭环并注明。
- `/project/[id]/files`、`/file/[projectId]`：无仓库真实空态；`/inbox`：待你处理列表（复用 `gateHolderOf`）。
- 侧栏「新任务」接通全局 NewTodoModal（项目选择 + 标题/规格 → 真实 POST → 跳转详情）。
- 实测对照方法：审计脚本对原版（4399，/api 反代到 4317 共享同一数据）与本地双端跑同一套 DOM 测量（列/卡几何、字号、底色）；对照截图存 `docs/screenshots/phase-c-*.png`。
- 诚实边界：原版卡片的「开始/确认/重跑」按钮与勾选完成依赖构建接口（本地 501），一律不渲染/不可点并注明；看板筛选器（创建者/持有者）暂缺。
- 验证：`typecheck`×2、`build`、`test:routes` 43/43（0 FAIL 0 WARN）、`test` 8/8、`test:e2e` 通过（工作台渲染 3 条种子任务四列看板 + Chief 占位）。

## 历史记录：阶段 B 实现记录（2026-10-31）

- 共享层：`lib/i18n.ts`（zh/en，跟随系统 locale，与原版行为一致）；`components/ui.tsx`（Button/TextField/ChoiceRow/Card/ListRow/EmptyState/Modal/SecretOnce/Badge 原语，全站唯一实现）；`lib/stores.ts` 扩展 user/api-keys/providers/secrets/skills/mcp/agents/usage 的加载器与 store。
- 真实 CRUD 页面：设置（外观/语言/通知偏好/关于）、账户（改名）、团队（成员+Agent、新建 Agent 弹窗）、新建团队、团队设置（改名/头像风格）、API 密钥（创建-明文只显示一次-吊销）、新建项目、项目设置（改名/描述/级联删除确认）、模型服务（厂商 Key 与自定义接入点表单、经桌面主进程探测模型、密钥只写）、密钥（团队/项目作用域、只写不读）、技能（列表/详情/桌面桥扫描导入/手动粘贴）、Agent 详情（模型/思考强度/默认技能/连接授权）、成员详情、机器（本机真实 idle 状态+空列表）、用量（三区间真实零数据）、连接/MCP 服务器（HTTP/stdio 自定义连接，两路由共享一份实现）。
- 本地语义页（不调用未实现接口）：反馈、GitHub×2、升级、登录（自动回工作台）、引导、二维码×2、MCP、管理页×3（非管理员空态）。
- 诚实边界示例：模型探测在浏览器标签页提示需要桌面环境；连接的 OAuth 目录标注云功能不可用；执行类能力均标注属于后续阶段。

## 历史记录：阶段 A 实现记录（2026-10-31）

- `src/renderer` 为独立 npm 包（Expo SDK 57、expo-router、React 19.2.3、react-native-web 0.21、NativeWind 4.2 + Tailwind 3.4、react-native-svg），版本经 `npx expo install` 对齐。
- 设计 token 从原版 CSS 逐值恢复（`global.css` 变量 + `tailwind.config.js` 语义色 + `theme/tokens.ts`）；字体为原版同两个 woff2，置于 `public/fonts`；图标为原版 bundle 内联 SVG path 数据重建（原版无图标库）。
- 复用接线：新增窄类型模块 `packages/types/src/{todo,thread,avatar,attachments}.ts`（逐行号标注来源）；恢复 `packages/core/src/todoList.ts`（bundle 模块 707）；core 四个文件的 `@tds/types` 引用改写到窄模块。`packages/types/src/index.ts` 仍为证据源码、禁止导入。
- 基础设施自写：`lib/api.ts`（createApi 语义）、`lib/sse.ts`（原生 EventSource + 重连 + 10s stale）、`lib/store.ts`（useSyncExternalStore）、`lib/stores.ts`（session/teams/projects/members/threads + SSE 增量）、`lib/bridge.ts`。
- 关键配置事实：`web.output:"single"` SPA；路由 baseUrl 必须设在 `expo.experiments.baseUrl:"/app"`（`web.basePath` 只影响静态多页导出，SPA 模板不消费它）；NativeWind 入口 `global.css` 必须含 `@tailwind base/components/utilities` 三指令，否则 Web 导出零工具类（本阶段调试中实际踩中并修复）；metro 层级查找必须保留（expo 自带嵌套 `expo/node_modules/expo-modules-core`）。
- 已知偏差（后续阶段处理）：Search/New task 按钮为禁用占位（属工作台阶段）；侧边栏折叠组默认展开。

## 历史记录：原版构建阶段（2026-10-31 已移除）

移除前曾用原版 Todos Web build 跑过 `npm run test:routes`：43 个路由在 Electron 中全部渲染，无错误边界页。当时页面调用、而本地仍返回 501 的接口，新前端写到对应页面时需要补齐或安静降级：`POST /api/analytics/first-touch`、`POST /api/teams/{id}/onboarding/setup-event`、`GET /api/teams/{id}/machines/hosted`、`POST /api/machine/enroll`、`GET /api/todos`、`documents/{id}`、`feedback`、`projects/{id}/branches|tree`、`github/repos|installations`、`qr-login/*`、`machines/{id}/activity`。（阶段 A 的占位页已做到零 501 调用；该清单继续约束 B–D 的真实页面。）

## 当前边界

- 本地核心执行与上述阶段 5 功能已实现，含持久等待队列、共享并发与有限安全重试。重试默认关闭，只覆盖无输出/工具/文件修改的瞬时生产轮错误；不自动重放任意失败或中断，不自动批准或合并。Chief 交互保持容量拒绝与 SDK 轮内策略，定时规则保持容量跳过语义。
- 任务计划/变更文档、Diff、版本和检查点均来自真实运行。问答卡、仓库树/单文件浏览、附件已实现。确认卡覆盖原版七类删除动作，输入卡覆盖设置密钥和更新团队；Build 与 Chief 主题均可回退，Chief 关注、只读自动汇报与本地任务/定时失败通知已实现；更多输入动作、独立定时唤醒、邮件及远程推送未实现。
- 附件缺少图片标注、Office 渲染/PDF 文本提取等；仓库浏览缺少上传、分支同步、HTML 单文件打包等，详细限制见各专题。删除/reset 不自动移除保留的 Git 分支/worktree，尚无统一清理入口。
- Chief 章程和独立压缩模型已进入执行：新轮次读取当前配置，章程注入系统提示，所选模型参与 pi 真实摘要调用；失败回退与取消已有专项回归。更换配置不会追溯改变已开始的轮次，也不会立即发起压缩。
- 普通任务/用户发起的 Chief 轮次按授权注入默认技能/MCP，密钥仅注入带 bash 的轮次；自动只读汇报不注入这些外部能力。一键 OAuth、desktop 独占租约、可选工具授权的实际工具、外部 CLI 运行时未接入。只读审核不能执行终端测试命令。Git worktree 是文件隔离，执行工具仍以当前本机用户权限运行。
- 本地选择 SQLite、备份格式与复刻服务端均为自行实现，不能当成原版云数据库或完整后端源码。云端登录、支付、云机器、托管 Git 推送、OAuth 和 OTA 不在当前本地版范围。
- macOS 13+ / Apple Silicon 目录包已验证，ad-hoc 签名、不用 asar，仅供本机个人使用。未做 Developer ID 签名/公证、Intel/Windows/Linux、升级与卸载验收，包体约 1.1 GB 尚未裁剪。
- 备份不包含绑定的 Git 仓库或 worktree；恢复依赖原仓库与保留的分支重建工作树，旧工作树保存在恢复前安全副本中供找回文件。备份不等于仓库备份，跨机器缺失路径会明确标记。
- HTTP MCP、DeepSeek `deepseek-flash` 与公共 DeepWiki 的有限实际调用已通过；其他厂商/模型、私有 MCP/OAuth 和真实编码/合并行为仍待联调。逐页原版对照也未形成全量 1:1 验收。历史临时脚本结果保留为记录，不能视为现在可一键复跑的已入库测试。

## 每轮开发检查

变更 TypeScript/API/存储运行 `npm run typecheck` 与 `npm run test`；前端变更另跑 `npm run typecheck:renderer`；变更构建入口运行 `npm run build`；桌面生命周期、preload 或资源定位变更需重新运行 `npm run test:e2e`；页面变更运行 `npm run test:routes`，并与原版页面并排对照（`npm run dev:original` 起参照，本地 `npm run dev` 或测试截图）。发现未验证项时更新本文件，不将计划或空响应当作验收证据。

全路由脚本会把部分应用/API/截图问题记录为 WARN，不保证每种问题都以非零退出；验收需检查日志和 `report.json`，分别核对正确路径、DOM、应用错误、API 错误与截图。单凭命令退出成功不能认定全页视觉验收通过。原版对照代理也未适配所有本地扩展，失败时先区分兼容差异与自写前端缺陷。
