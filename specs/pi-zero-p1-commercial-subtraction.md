# Pi Zero P1 废弃模块减法与桌面包瘦身规格

## 1. 背景与目标

在完成 P0（空闲 Pi 进程自动休眠 + 移除 `@arms/rum-electron` / `@opentelemetry/*` / 商业域名 / `ZCODE_AGENT_ENGINE=legacy`）之后，桌面端仍有三类明显的历史冗余：

1. **零引用死包**：`packages/formal-proof` 与 `packages/share-ui` 不被 Pi Zero 任何运行时代码引用；
2. **Host 后台仍在运行的 5 大商业/废止服务**：`IMarketingTouchService`、`ICloudContentService`、`IBotsService`（及其拉入的 `@larksuiteoapi/node-sdk`）、`IOffPeakTaskService`（含 SQLite `OffPeakTaskRepo` 与后台 `startSync()` 轮询）与 `IHighspeedCardService`，即使 UI 入口已隐藏，每次启动窗口仍在后台初始化、建表、跑定时同步并被打包进安装包；
3. **Renderer 主包仍静态打包的废弃重型设置页**：`SettingsPage`、`WorkspaceShellLayout` 与 `AnimatedSidePanePanel` 仍静态导入 `AutomationsSection`、`PluginStorePage`、`SourceServerManagementPanel`、`SubagentsSection`、`ComputerUseSection`、`HooksSection` 等数百 KB 旧代码。

## 2. 边界与变更规则

### 2.1 移除零引用死包

- 删除 `packages/formal-proof/` 与 `packages/share-ui/`；
- 清理 `architecture-policy.yaml`、`.oxlintrc.json`、`scripts/bootstrap.mjs` 中对 `formal-proof` 的引用。

### 2.2 Host 侧停用 5 大商业服务并从桌面包移除 `@larksuiteoapi/node-sdk`

- 在 `packages/services/src/pi-runtime/adapters/piDisabledCommercialServices.ts`（位于已纳管模块 `pi-runtime` 的 `adapters/` 层）提供零 IO、零 SQLite、零网络、零定时器的轻量 disabled 实现：
  - `createDisabledMarketingTouchService()`
  - `createDisabledCloudContentService()`
  - `createDisabledBotsService()`
  - `createDisabledOffPeakTaskService()`
  - `createDisabledHighspeedCardService()`
- 在 `packages/services/src/node.ts` 的 `createLocalServices` 中改用上述轻量实现注册对应服务通道，彻底停止实例化 `BotsRepo`、`createBotsService`、`OffPeakTaskRepo`、`OffPeakTaskService`、`HighspeedCardService`、`createMarketingTouchService`、`createCloudContentService`；
- 从 `packages/desktop/package.json`、`packages/desktop/electron-builder.config.js`、`packages/desktop/scripts/bundle.mjs`、`packages/desktop/tsup.config.ts` 移除 `@larksuiteoapi/node-sdk` 依赖与外部化注入。

### 2.3 斩断 Renderer 主包对废弃重型旧页面的静态导入

- 在 `packages/ui/src/SettingsPage.tsx`、`packages/ui/src/app-shell/WorkspaceShellLayout.tsx`、`packages/ui/src/app-shell/AnimatedSidePanePanel.tsx` 中移除已下线页面的静态 import 与死渲染分支（`AutomationsSection`、`PluginStorePage`、`SourceServerManagementPanel`、`SubagentsSection`、`ComputerUseSection`、`HooksSection`），大幅缩减前端打包产物与首屏解析耗时。

## 3. 验收标准

1. `packages/formal-proof` 与 `packages/share-ui` 已删除，工作区安装与锁文件同步通过。
2. `packages/desktop` 源码、依赖与打包配置不再包含 `@larksuiteoapi/node-sdk`。
3. `packages/services/src/node.ts` 不再实例化上述 5 大后台商业服务。
4. `pnpm typecheck`、`pnpm lint`、`pnpm architecture:check --changed`、`pnpm test:architecture`、Pi 服务测试与完整桌面生产构建 `pnpm run build:bootstrap` 全部通过。
5. 版本升至 `v0.1.12` 并推送至 GitHub 触发 Windows Release 自动打包。
