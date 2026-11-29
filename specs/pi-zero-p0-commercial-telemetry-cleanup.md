# Pi Zero P0 商业遥测、商业域名与旧引擎分支清理规格（P0-2）

## 1. 背景与目标

Pi Zero 定位为纯本地、免登录、独立发行的原生 Pi 桌面编程工作台。目前壳子中仍残留原版 ZCode 的部分商业遥测 SDK、商业域名配置和已退役旧引擎回退分支：

1. `@arms/rum-electron` 依赖、专属 patch 以及主进程/preload/renderer 中的 ARMS 初始化与多处自定义上报；
2. `@opentelemetry/*` 依赖及主进程 OTLP Proto 导出链（`localTtftExporter`、`rendererActionTraceBroker`、`rendererActionTraceExporter`），并连带在打包配置中强制注入多组 OTel 与 `@babel/runtime` 依赖闭包；
3. `.env.production` / `.env.development` / `.env.example` 中仍指向原版商业域名（`zcode.z.ai`、`chat.z.ai`、`api.z.ai`、`cdn-zcode.z.ai`）与商业 OAuth `client_id`；
4. `packages/services/src/node.ts` 仍保留 `ZCODE_AGENT_ENGINE=legacy` 运行时切换分支，尽管 `apps/zcode-cli` 已移除。

本规格定义 P0 阶段的最小安全切除边界：彻底移除上述商业遥测依赖与旧引擎切换分支，同时保持现有桌面 IPC 契约、类型检查、Lint、架构治理门禁与构建链路全绿。

## 2. 边界与变更规则

### 2.1 彻底移除 `@arms/rum-electron`

- 从 `packages/desktop/package.json` 移除 `@arms/rum-electron`；
- 从根 `package.json` 的 `pnpm.patchedDependencies` 移除 `@arms/rum-electron@0.0.3`，删除 `patches/@arms__rum-electron@0.0.3.patch` 与 `scripts/test/arms-patch-install-contract.test.mjs`；
- 从 `vitest.config.ts` 移除 `@arms/rum-electron` 与 `@arms/rum-electron/browser` 别名；
- `packages/desktop/src/main/appARMSBootstrap.ts` 改为纯本地 no-op（导出已 resolved 的 `armsInitPromise = Promise.resolve()`，零第三方 SDK 导入）；
- `packages/desktop/src/shared/armsBrowserInit.ts` 改为纯本地 no-op（不导入 `@arms/rum-electron/browser`）；
- `packages/desktop/src/preload/index.ts` 不再安装 ARMS Bridge 转发与 patch；
- `packages/desktop/src/main/` 下所有调用 `armsRum.*` 的遥测模块（`databaseStartupTelemetry.ts`、`desktopMainIpcRemote.ts`、`desktopMcpTelemetry.ts`、`desktopNetworkTelemetry.ts`、`desktopResourceTelemetry.ts`、`desktopStabilityTelemetry.ts`、`desktopZCodeDataSizeTelemetry.ts`）移除 `@arms/rum-electron` 导入与调用；
- `packages/desktop/src/main/index.ts` 不再初始化 `armsUserIdentitySync` 及 ARMS 后台采集/上报注册，保留本地 crash 捕获与诊断日志。

### 2.2 彻底移除 `@opentelemetry/*`

- 从 `packages/desktop/package.json` 移除 `@opentelemetry/api`、`@opentelemetry/exporter-metrics-otlp-proto`、`@opentelemetry/exporter-trace-otlp-proto`、`@opentelemetry/resources`、`@opentelemetry/sdk-metrics`、`@opentelemetry/sdk-trace-base`；
- 从 `packages/desktop/electron-builder.config.js` 的 `REQUIRED_ASAR_RUNTIME_MODULES` 与 `packages/desktop/scripts/bundle.mjs` 的 `requiredRuntimeModules` 中移除所有 `@opentelemetry/*` 条目；
- `packages/desktop/src/main/localTtftExporter.ts`、`localTtftSpans.ts`、`rendererActionTraceBroker.ts`、`rendererActionTraceExporter.ts` 改为零 `@opentelemetry/*` 依赖的轻量 no-op 实现，保持 `main/index.ts` 与 `rendererActionTraceIpc.ts` 的现有函数签名兼容。

### 2.3 清理商业域名默认配置与旧引擎开关

- `.env.production`、`.env.development`、`.env.example` 清空原版商业服务端域名（`zcode.z.ai`、`chat.z.ai`、`api.z.ai`、`cdn-zcode.z.ai`）与商业 OAuth `client_id`，注明 Pi Zero 为纯本地应用、默认不连接原版商业服务端；
- `packages/services/src/node.ts` 移除 `ZCODE_AGENT_ENGINE=legacy` 开关及 `createZCodeAgentService(...)` 回退装配分支，固定只装配 `createPiAgentService`（保留模块导出以不破坏尚未清理的历史测试辅助工具）。

## 3. 验收标准

1. 全仓 `packages/` 中不再存在对 `@arms/rum-electron` 与 `@opentelemetry/*` 的源码导入或运行时依赖声明。
2. `packages/desktop/electron-builder.config.js` 与 `packages/desktop/scripts/bundle.mjs` 不再强制注入 `@opentelemetry/*`。
3. `.env.production`、`.env.development`、`.env.example` 不再包含原版 ZCode 商业域名或商业 OAuth `client_id`。
4. `packages/services/src/node.ts` 不再读取 `ZCODE_AGENT_ENGINE` 或回退实例化 `createZCodeAgentService`。
5. `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed`、`pnpm test:architecture` 及 Pi 相关测试均通过。
