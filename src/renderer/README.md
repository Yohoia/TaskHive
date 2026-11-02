# TaskHive 前端

自行编写的 Expo 前端工程（Expo SDK 57 + Expo Router + React Native Web + NativeWind，React 19.2.3），与原版 Todos 同一技术栈。页面布局、样式与交互以原版为参照，代码自己写，不复制原版压缩 JS。

更新于 2026-11-02：前端 A–D 已完成，阶段 4 任务闭环与阶段 5 的主要本地扩展均已有界面。最近的 43 个路由通过路径/DOM/API 检查；全路由截图存在 Electron 截图错误，不能称为 43 页视觉验收全部通过，也不代表每条原版能力都已实现；具体边界见 [验证记录](../../docs/VALIDATION.md)。

## 结构

- `app/`：43 个路由 + `_layout.tsx`（包含真实业务页、兼容重定向及云能力的本地说明页）。
- `components/`：AppDrawer/Sidebar、PageShell、Providers、ErrorBoundary、共享 `ui.tsx`；`chat/board/todo` 承载会话、看板、计划、Diff、审核、问答/确认/输入卡与回退；`attachments/memory/repository/schedules/settings` 承载阶段 5 功能。图标在 `icons.tsx`，按原版内联 SVG path 重建。
- `lib/`：`api.ts`（同源 fetch 封装）、`sse.ts`（EventSource 重连 + stale）、`store.ts`/`stores.ts`（轻量状态 + 团队 SSE 增量）、`bridge.ts`（`window.__TDS_DESKTOP__`）。
- `theme/`：设计 token（`tds-theme` 存储、亮暗切换、语义色表）。
- `public/`：`favicon.svg`、`fonts/`（原版 Inter / JetBrains Mono woff2）。
- `scripts/mount-at-app.mjs`：导出后把 SPA 模板的资产 URL 兜底改写到 `/app`（SDK 57 的 `experiments.baseUrl` 已原生处理时零改动）。
- 工程配置：`package.json`（独立依赖，经 `npx expo install` 对齐 SDK 57）、`app.json`（`web.output:"single"`、`experiments.baseUrl:"/app"`）、`babel/metro/tailwind` 配置、`global.css`（token 变量 + `@tailwind` 指令 + @font-face）。

## 命令

以下命令均从产品根目录 `taskhive/` 执行；首次构建前运行 `npm install` 和 `npm --prefix src/renderer install`。Metro 预览不能替代真实桌面桥接与 Next API 验收，日常完整启动用根目录 `npm run dev`。

```bash
npm --prefix src/renderer run export      # 导出到 out/renderer（根 npm run build 会调用）
npm --prefix src/renderer run typecheck   # renderer 类型检查（根 npm run typecheck:renderer）
npm --prefix src/renderer run start       # Metro dev server（浏览器开发预览）
```

并排对照：根目录 `npm run dev:original` 在 `127.0.0.1:4399/app` 伺服原版构建并把 `/api/*` 反代到本地服务（默认 4398 端口起一个 `npm run server`）。参照资料在项目外：原版构建 `../../../todos/web`、可读副本 `../../../todos/web-beautified`；接口契约见 [API-CONTRACTS.md](../../docs/API-CONTRACTS.md)；路由清单见 [smoke-routes.cjs](../../tests/e2e/smoke-routes.cjs)。产品根目录下的原版共享逻辑在 `packages/core`、`packages/types`（禁止导入 types 的 index.ts barrel，用窄模块）。

构建输出到 `out/renderer`，由 `src/server/renderer.ts` 挂载在 `/app`。

对照服务需先构建并单独启动本地 API，例如在产品根目录运行 `TASKHIVE_PORT=4398 TASKHIVE_DATA_DIR=/tmp/taskhive-reference npm run server`，再在另一终端运行 `npm run dev:original`。原版参照页面中的写操作会通过代理修改该数据目录；请使用独立测试数据。代理只改 Origin/Host，不转换响应；本地 `plan:'local'` 等扩展与原版客户端存在差异，可能导致旧 bundle 报错。此命令用于取样对照，不代表旧前端与当前 API 全兼容，也不代表云功能可用。

## 当前能力与限制

- 团队支持配置多个 Agent，可分别分配规划、执行、独立审核与 Chief；实际运行时只有 pi，同一 Todo 并非多个 Agent 同时自治执行。
- Chief 的章程和独立压缩模型控件已接通执行：下一次新 Chief 轮次读取配置，既有主题继续生效。章程进入系统提示，长对话自动压缩使用所选模型；默认或模型故障时使用主模型，停止会取消压缩。服务端校验章程长度和团队内模型引用，错误经现有提示显示。可选工具权限开关仍不能当作实际工具已提供。

- Chief 设置 → 关注与提醒显示真实关注任务并支持取消。主题内的关注消息通过 resync 重读，自动汇报内部提示隐藏；打开主题标已读，后台更新保持未读。`settings/LocalNotifications.tsx` 在设置 → 通知显示持久记录及已读操作，正文由服务端 markdownExcerpt 去除内部链接格式。前台 toast、后台按 push 开关使用现有桌面通知桥接；无邮件、独立定时唤醒或退出应用后的投递。macOS 关窗口只是隐藏，服务仍可运行；真正退出应用才停止。

- HTTP MCP 已有 JSON/SSE、认证/会话/分页及停止清理专项验证，真实 DeepSeek + 公共 DeepWiki 的只读规划在开发服务和本机包通过；其它厂商/私有 MCP 未验证。准备连接与获取工具列表期间也可用既有停止入口取消，不需要新页面。
- 默认技能、MCP 连接、密钥授权均由服务端下发执行器，前端只编辑配置；可选的 remote_shell 等工具开关尚无实际工具实现。
- 附件支持选择、粘贴、拖放、图片查看与文档预览；Office 文件提供下载，图片标注等未实现。普通 TextInput 中的附件标记不是原版富文本 chip 编辑器。
- 记忆支持筛选、编辑、版本对比；仓库浏览读取提交内容，支持分支、历史和文件预览；确认卡已覆盖原版七类删除动作，输入卡支持密钥/团队；回退支持 Build 与 Chief，Chief 回退保留已执行的资源操作。
- `settings/TaskQueueSettings.tsx` 管理本机共享并发（默认 4）、新 Build 的自动重试上限（默认 0，可设 0–3）与暂停/继续；`todo/QueueNotice.tsx` 显示队列位置、阻塞原因或重试时间，支持取消并跳转设置。取消初次排队后恢复「开始」，历史保留。机器页可设置更低的并发上限；团队 `task_queue` 事件使等待任务重读状态。
- 设置 → 通用 → 数据提供本地加密备份恢复；Electron 可自动重启完成恢复，独立服务需要手动重启。
- 本地化使用 `lib/locales/{en,zh,zh-TW,ja}.json` 的原版文案；新增本地文案放 `lib/i18n-local.ts`。页面级中文与其他视觉偏差见验证记录，不宣称完整 1:1。

页面修改后按范围运行根目录 `npm run typecheck:renderer`、`npm run build`、`npm run test:routes`，并检查真实界面；任务交互用 `npm run test:task`。库替换、确认卡、回退及后续队列/关注/通知的运行验收见验证记录。全路由脚本需检查最终 report 的应用错误、API 错误与截图错误，不能仅凭进程退出码认定所有项通过；本轮文档对齐不重跑这些运行项。


Markdown 使用 `react-native-marked@8.3.3`（内部 `marked@18.1.2`，同时作为直接依赖锁定），保留任务项、引用 chip 和附件的定制 renderer，表格按正文栏排版。头像使用 `@dicebear/core@9.4.2` 与 `@dicebear/collection@9.4.2`，复用原版 seed/128px/framing 规则；十种风格在本地生成 SVG，不请求外部头像服务。这些是与原版同库的兼容版本，不是声称恢复了原版 lockfile。
