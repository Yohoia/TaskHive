# TaskHive 前端

自行编写的 Expo 前端工程（Expo SDK 57 + Expo Router + React Native Web + NativeWind，React 19.2.3），与原版 Todos 同一技术栈。页面布局、样式与交互以原版为参照，代码自己写，不复制原版压缩 JS。

## 结构

- `app/`：43 个路由 + `_layout.tsx`（阶段 A 为占位页，真实页面按 B→C→D 阶段逐个落地）。
- `components/`：AppDrawer/Sidebar（原版导航结构）、PageShell、icons（原版 SVG path 数据）、Providers、ErrorBoundary。
- `lib/`：`api.ts`（同源 fetch 封装）、`sse.ts`（EventSource 重连 + stale）、`store.ts`/`stores.ts`（轻量状态 + 团队 SSE 增量）、`bridge.ts`（`window.__TDS_DESKTOP__`）。
- `theme/`：设计 token（`tds-theme` 存储、亮暗切换、语义色表）。
- `public/`：`favicon.svg`、`fonts/`（原版 Inter / JetBrains Mono woff2）。
- `scripts/mount-at-app.mjs`：导出后把 SPA 模板的资产 URL 兜底改写到 `/app`（SDK 57 的 `experiments.baseUrl` 已原生处理时零改动）。
- 工程配置：`package.json`（独立依赖，经 `npx expo install` 对齐 SDK 57）、`app.json`（`web.output:"single"`、`experiments.baseUrl:"/app"`）、`babel/metro/tailwind` 配置、`global.css`（token 变量 + `@tailwind` 指令 + @font-face）。

## 命令

```bash
npm --prefix src/renderer run export      # 导出到 out/renderer（根 npm run build 会调用）
npm --prefix src/renderer run typecheck   # renderer 类型检查（根 npm run typecheck:renderer）
npm --prefix src/renderer run start       # Metro dev server（浏览器开发预览）
```

并排对照：根目录 `npm run dev:original` 在 `127.0.0.1:4399/app` 伺服原版构建并把 `/api/*` 反代到本地服务（默认 4398 端口起一个 `npm run server`）。参照资料在项目外：原版构建 `../../../todos/web`、可读副本 `../../../todos/web-beautified`；接口契约 `docs/API-CONTRACTS.md`；路由清单 `tests/e2e/smoke-routes.cjs`。可直接导入的原版共享逻辑在 `packages/core`、`packages/types`（禁止导入 types 的 index.ts barrel，用窄模块）。

构建输出到 `out/renderer`，由 `src/server/renderer.ts` 挂载在 `/app`。