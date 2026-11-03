# 外部 Runtime 检查与修复（2026-11-02）

## 当前结果

已修复初次检查发现的产品缺口，并重新生成 `release/mac-arm64/TaskHive.app`。四个外部驱动均有自动化协议回归；真实 Claude Code 和 Codex 已在开发输出中完成 Chief 对话续接/原生回退，以及任务规划 → 确认 → 隔离 worktree 写文件 → 审阅。后续已确认 dsh/ZCode 桌面应用一直存在，早先“未安装”是探测路径漏查造成的错误判断；现在两者真实探测均通过，模型对话仍未验收。

### 桌面应用漏检的后续修复

用户指出已安装 dsh 和 ZCode 后，实际发现两者没有 PATH shim：

- dsh：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`，真实版本 `0.2.1-rc.5`，自定义网关状态 `no_limits`，57 个模型。
- ZCode：`/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs`，真实版本 `0.17.1`，状态 `ok`，57 个模型。

现补查系统和用户 Applications 下的这两个 CLI 入口；显式 BIN 和 PATH 继续优先，override 测试模式仍不会自动启动本机 CLI。dsh 还修复了“只认官方登录”的限制：按已复制模型配置的 `apiKeyEnv` 读取 owner `.env`，只向 dsh 子进程传递所需变量，不把密钥写入全局环境或日志；探测与真实驱动使用同一凭据来源。`.env` 和模型路由配置变化也纳入刷新检查。

新增两项回归分别先复现路径漏检、自定义网关误报 signed_out，再修复并通过。两项类型检查、完整构建、50/50 默认测试和签名检查通过；正在运行的开发版已重启并通过原 API 复验。此前把“未找到 CLI”当成“本机未安装”的说法已纠正。新包在精简 PATH 下也实际探测到四个 Runtime，dsh/ZCode 各 57 个模型，包内工作流冒烟通过。此次没有调用 dsh/ZCode 模型，也没有更改它们的登录文件。

### 已完成

- **桌面环境和安装检测**：启动时从用户登录 shell 获取环境，处理启动输出、多行值、超时与失败回退；常用路径也进入子进程 PATH，支持旧 Claude、fnm 和自定义 Volta。约每 20 秒检查 CLI 与认证文件变化，约每 5 分钟重探测。
- **Codex 登录/配置**：自定义 provider 若要求 OpenAI auth，空账户会正确判为 `signed_out`；隐藏模型不列入目录。真实对话还发现重放整个 effective provider 表会因未选中 provider 的 auth 默认值失败，现仅传当前 provider 和必要路由配置，已通过真实对话回归。
- **备选运行配置**：Agent 最多 8 项预设，可增删改、设为默认；任务规划/执行分别选择预设、思考档位与机器；换 Agent 清掉旧选择，删除预设回退默认。同 Agent 分阶段可使用不同 runtime，权限/技能/记忆仍属于原 Agent。Chief 运行任务工具也支持预设。
- **模型服务和用量**：模型服务按已安装 CLI 分标签；订阅页显示 CLI 真实上报的额度窗口、重置时间、刷新及遮蔽邮箱。无上报数字时不伪造窗口，API key/第三方网关显示无套餐额度。Token 记录和模型分组保留真实 runtime；未上报 Token 的驱动不写虚假的零统计。
- **交付**：已重新打包 macOS arm64 应用并通过 `codesign --verify --deep --strict`，最终包内普通工作流冒烟通过；真实 Claude Code 和 Codex 在包内也完成 Chief 续接/回退及隔离任务全流程，均通过。最终包的 main/server/executor 与构建输出逐字节一致。

### 已运行验证

- 根与 renderer 两项类型检查通过，完整构建通过，`npm test` **50/50** 通过。
- `runtime-discovery.test.mjs`：真实进程夹具验证登录误判、隐藏模型/额度、provider 选择、安装路径；登录 shell 覆盖多行输出/噪声/超时/失败回退。
- `run-presets.test.mjs` / `run-config.test.mjs`：API 校验、同 Agent Pi 规划 → Codex 预设执行、档位覆盖、删除后默认回退、机器固定值与旧选择清理。
- `external-protocols.test.mjs`：dsh/ZCode 夹具走真实 API、执行器与 stdio MCP，覆盖首轮/续接、平台工具调用、停止和 checkpoint 回退。ZCode 的数据库夹具验证字节隔离/恢复，不验证真实 SQLite 格式。
- `runtime-switch.test.mjs`：Pi ↔ Codex 交接、真实工具桥、目录/开关、额度刷新与 Token runtime 身份。
- `smoke-runtime-live.mjs`：真实 Claude Code 2.1.316（`sonnet`）与 Codex 0.166.0（`gpt-6.1-sol`）在开发版中均通过首轮/续接、Chief 原生回退、任务 plan/confirm/implement/review；准确核对 `result.txt` 内容及原仓库 HEAD/工作区未改变。此测试会使用现有 CLI 登录并产生真实模型调用，默认测试不会运行它。
- 43/43 路由检查通过，日志没有 FAIL/WARN；新增界面另用 ego-browser 验证 CLI 标签/目录、订阅百分比和刷新、预设编辑保存与启动任务配置入口。
- `smoke-packaged.mjs`：真实应用二进制、包内资产一致性、Pi Chief/回退/确认卡、队列重启和关注通知通过。

桌面任务 UI 专项也通过：增加真实鼠标点击回归，先用命中测试确认预设控件未被其他行遮挡，再点击并验证 API 中 presetId 实际更新。启动任务的配置与档位采用内联胶囊，避免原绝对下拉的层叠/滚动裁剪问题。

最终应用以模拟 Dock 的精简 PATH（`/usr/bin:/bin:/usr/sbin:/sbin`）启动后，Claude Code 仍返回 5 个模型、Codex 65 个模型，状态分别为 no_limits（本机网关无套餐窗口）/ok。此项只探测，不调用模型；不是声称人工从 Finder/Dock 启动验收。

新增界面截图（隔离夹具数据，非真实账户）：[CLI 模型目录](screenshots/runtime-provider-codex.png)、[订阅窗口](screenshots/runtime-subscription.png)、[预设编辑](screenshots/runtime-preset-editor.png)、[任务配置](screenshots/runtime-task-selection.png)。已逐张目视检查。

临时日志：`/tmp/taskhive-runtime-gaps-{build,tests-final,package-final,routes,packaged-final,packaged-live,task-ui,dock-probe}.log`；真实开发验收日志为 `/tmp/taskhive-real-{claude,codex}-full.log`。测试临时数据、仓库、凭据夹具均清理，不覆盖日常 TaskHive 数据或修改用户 CLI 登录文件。

### 仍需外部环境的验收

- dsh、ZCode 的真实模型对话和任务执行；真实 CLI 的版本、凭据/模型目录探测已通过，业务轮次目前只做协议夹具。没有安装全局 shim 或伪造登录。
- 真实独立 AI 审核/合并等更广泛业务场景不在本轮 real-CLI smoke 中，确定性套件保留相关业务覆盖。外部 CLI 版本升级仍需重跑。
- 交接采用有界消息记录；工具结果摘要与可选 LLM 概括仍属增强设计，不作为这轮已完成能力。

Codex 协议对照：[OpenAI Docs — Codex App Server](https://learn.chatgpt.com/docs/app-server)；本机 0.166.0 实际行为和真实进程回归是本轮兼容性结论的直接依据。

## 初次检查记录（修复前，保留历史证据）

以下是用户要求修复前的检查记录，其中“旧包”“未完成”等措辞对应当时状态，以本页前半部分为最新结果。

结论：Claude Code、Codex、DeepSeek Harness（dsh）、ZCode 四个外部 Runtime 的探测、配置和执行驱动均已写入当前源码；另有内置 Pi。不能将其描述为四个 Runtime 均已完成真实端到端验收。仓库现有 macOS 打包产物尚未包含这轮接入。

本轮只检查并重新构建、运行测试，没有修改产品代码，没有发送真实模型对话，也没有重新打包。

## 本机探测结果

直接调用当前源码的 `probeRuntime()`，临时目录完成后清理。结果如下：

| Runtime | 可执行路径 | 版本 | 状态 | 模型数 |
| --- | --- | --- | --- | --- |
| Claude Code | `/Users/huangshui/.local/bin/claude` | 2.1.316 | `ok` | 5 |
| Codex | `/Users/huangshui/.local/bin/codex` | 0.166.0 | `ok` | 65 |
| dsh | 未找到 | — | `not_installed` | 0 |
| ZCode | 未找到 | — | `not_installed` | 0 |

将进程 `PATH` 缩减为 `/usr/bin:/bin:/usr/sbin:/sbin` 后重新探测，Claude Code 和 Codex 仍分别返回 `ok`、5 和 65 个模型。本机这两个 CLI 都是原生 arm64 可执行文件，通过 `~/.local/bin` 的符号链接找到。这证明当前机器在精简 PATH 下仍可探测；本轮没有启动 Finder/Dock 中的真实 TaskHive 窗口，不能据此声称已恢复完整桌面 shell 环境。

实现位置：`src/runtime/process.ts`、`src/runtime/probe.ts`、`src/runtime/homes.ts`。Claude 使用 Agent SDK 的 `accountInfo()` / `initializationResult()`；Codex 使用 `app-server` 的 `config/read` / `account/read` / `model/list`，探测没有调用 `turn/start`。

## 接入与验证范围

- 四个驱动均已登记在 `src/executor/externalDrivers.ts`，执行器按 Runtime 分流。机器状态、模型目录、开关、Agent/Chief 的 RuntimePicker、下一轮 Session 交接、MCP 平台工具桥均有实现。
- 本轮 `npm run typecheck`、`npm run typecheck:renderer`、`npm run build` 均通过；`npm test` 为 **40/40 通过**。构建/测试日志在 `/tmp/taskhive-runtime-audit-build.log`、`/tmp/taskhive-runtime-audit-tests.log`，属于临时文件。
- `tests/integration/runtime-switch.test.mjs` 使用模拟 Codex CLI，覆盖 Pi → Codex → Pi、交接、续接、模型校验、禁用和 MCP 工具调用。它不能替代真实 Codex 对话测试。
- 四个外部 Runtime 的真实对话、任务规划/执行/审核/回退仍未在本轮验收；当时因路径漏检误报 dsh/ZCode 未安装，后续已纠正。既有验证记录也没有四者真实对话已通过的证据。
- `runPresets`、任务级运行配置选择、外部额度/用量展示仍未完成。交接只包含有长度上限的消息记录，不含工具结果或 LLM 摘要。见 `docs/TODOS-CHIEF-RUNTIME-ANALYSIS.md` 第 10 节。

## 发现的问题

### 现有打包产物仍是旧代码

`release/mac-arm64/TaskHive.app/Contents/Resources/app/out/server/api.js` 的 `machineView()`（检查时第 2343 行起）没有 `runtimeMachineFields()` 或外部 Runtime 字段；包内服务端和执行器均未找到当前接入所需的 `runtime_not_installed`、`TASKHIVE_RUNTIME_DISCOVERY` 等实现标记。包内服务端文件早于当前 Runtime 源码。

因此，本轮构建后的开发输出具备探测能力，但不能期待仓库这份旧 `.app` 展示本机 CLI。需要重新打包并做包内复验。本轮未检查其他目录中可能另行安装的 TaskHive 副本。

### Codex 自定义 provider 的登录状态误判（已复现）

`src/runtime/probe.ts` 的 `codexModels()` 仅在默认/OpenAI provider 下将空账户判为 `signed_out`；对其他 provider 没有检查其 `requires_openai_auth`。

隔离的 stdio JSON-RPC 夹具返回：

```json
{
  "config": {
    "model_provider": "needs-openai",
    "model": "test-model",
    "model_providers": {
      "needs-openai": { "requires_openai_auth": true }
    }
  },
  "account": null
}
```

调用真实 `probeRuntime('codex', ...)` 路径的结果为 `no_limits`、1 个模型；应判为 `signed_out`。这可能导致界面允许选择实际上还需要登录的 Runtime。未修改本机配置，夹具和临时目录已删除。这不表示本机当前登录状态存在问题。

### 桌面环境兼容性落后于原版

TaskHive 当前补查 PATH、`~/.local/bin`、npm-global、默认 Volta、nvm、Homebrew，以及 Codex.app 内置 CLI；没有恢复登录 shell 环境，也没有原版的 Claude 旧目录 `~/.claude/local`、fnm 默认目录和自定义 `VOLTA_HOME` 路径支持。使用这些安装方式，或 CLI/认证助手依赖 shell 中的环境变量时，仍可能失败。本机已安装的两个原生 CLI 不受上述路径缺口影响。

README 第 67、85 行仍保留“实际执行运行时只有 pi”“外部 CLI 待探测接入”等旧描述，与当前源码和第 63 行验证边界不一致，后续应同步整理。

## 原版 Todos 的检测流程

以下是本地 Todos v0.1.23 提取代码的静态观察，本轮没有启动原版应用：

1. 桌面 worker 启动前，通过用户 shell 的 `-ilc` 执行 marker + `env -0`，捕获并合并登录 shell 环境；失败时补常见安装目录。见 `todos/desktop/src/main/machine/shellEnv.ts:49`、`worker.ts:58`。
2. machine 遍历 Runtime 驱动，调用 `bin()` 判断安装。路径优先级为 `TDS_*_BIN` → PATH → Runtime 专属目录 → 通用安装目录 → 桌面应用中的 CLI 副本；检查可执行文件，而不是查询 npm 安装列表。见 `todos/machine-beautified/machine-dist.js:6306`、`:6346`、`:24888`。
3. Claude 的命令为 `claude`，支持 `TDS_CLAUDE_CODE_BIN` 和 `~/.claude/local`；用 Agent SDK 获取账户、初始化模型和额度。见同文件 `:6430`、`:8140`。
4. Codex 支持 `TDS_CODEX_BIN` 和系统/用户 Applications 下的 Codex.app CLI；使用 app-server 获取账户、模型和额度。仅当自定义 provider 不要求 OpenAI 登录时，才允许空账户作为可运行配置。见同文件 `:8191`、`:8642`、`:9324`。
5. 安装列表随约 20 秒 heartbeat 重新检查；额度/模型探测在启动后延迟约 10 秒执行，之后约每 5 分钟刷新；Codex auth 文件 mtime 变化还会触发刷新。版本通过 `--version` 读取并缓存，presence 上报 `runtimes`、`runtimeUsage`、`runtimeVersions`。见同文件 `:26511`、`:27044`。TaskHive 当前为启动/登记后后台探测、每 5 分钟刷新和手动刷新，没有上述独立的 20 秒安装/auth 变化检查。

REA 证据：`ev_4a232975e6bd48bf708cd0b0abc5c960fe06d4a9d9139f0066faa05d9789aa8d`；原始 `todos/machine/dist/index.js` SHA-256：`274019d0c89d71a674c6c1b210fd119483bd9fee5b4f5f4e03c8b5f10c2890cd`。原始 JS 完整语法解析，语义图有节点上限；具体流程另以对应美化代码直接核对，不作原版所有 Runtime 的全量结论。
