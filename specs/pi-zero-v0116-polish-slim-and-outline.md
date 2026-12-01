# Pi Zero v0.1.16 体验精修、包体瘦身与对话大纲规格

## 1. 背景与目标

基于 v0.1.15 全仓审计（桌面打包/自动更新、视觉与品牌、聊天交互、Pi 运行时能力），本轮 v0.1.16 聚焦四条并行主线，目标是把桌面包体与更新链路修稳、补齐高频日常交互，并打通尚未接线的 Pi 原生运行时能力：

1. **Track 1 — 桌面打包瘦身、自动更新可靠性与本地生产默认项**（`packages/desktop`）
2. **Track 2 — DSH 悬停展开对话大纲、深色反色按钮修复、Pi Logo 统一与侧栏行内筛选**（`packages/ui`）
3. **Track 3 — 输入栏遥测/快捷 `/compact`/一键思考强度、顶栏 Pi 动作与设置页清理**（`packages/ui`）
4. **Track 4 — Pi 运行时 `/compact <instructions>`、扩展 UI `notify`/`set_editor_text` 与实时配置同步**（`packages/services` + `packages/ui`）

---

## 2. 四条主线设计

### Track 1：桌面打包瘦身、自动更新与构建默认项

#### 1.1 `app.asar` 死依赖与类型声明裁剪（`packages/desktop/electron-builder.config.js`）

- **根因**：Vite 已将 `@zcode/ui` 与前端重依赖全量打进 `out/renderer/`，tsup 已将 `@zcode/*` 内联进 `out/{main,host}`，但 `electron-builder` 仍按 `package.json` 依赖图把数百 MB 前端可视化/商业/测试包及 `.d.{ts,mts,cts}` 打包进 `app.asar/node_modules/`（v0.1.15 基线 `341.89 MB`）。
- **规则**：
  - 在 `PACKAGING_PRUNE_PATTERNS` 统一排除 `!**/*.d.ts`、`!**/*.d.mts`、`!**/*.d.cts`；
  - 排除已确认主进程/Host 零启动依赖的前端/商业/测试重包：`echarts`、`mermaid`、`pdfjs-dist`、`lottie-web`、`@extend-ai`、`@dukelib`、`@larksuiteoapi`、`cytoscape`、`cytoscape-*`、`world-atlas`、`@shikijs`、`shiki`、`lucide-react`、`highlight.js`、`msw`、`@rive-app`、`playwright-core`、`katex`、`@radix-ui`、`lexical`、`@lexical`、`framer-motion`、`recharts`、`three`、`codemirror`、`@codemirror`、`@lezer`、`monaco-editor`、`xlsx`、`docx`、`d3-*`、`streamdown`、`@xyflow`、`@tanstack`、`tailwindcss`、`@tailwindcss`；
  - **严格保留**：`out/{main,host,preload}` 实际 `import`/`require` 的全部运行时包、`REQUIRED_ASAR_RUNTIME_MODULES` 闭包，以及 `asarUnpack`（`@napi-rs/keyring-*`、`node-pty`）。

#### 1.2 Windows Clash/系统代理自动更新支持（`packages/desktop/src/main/desktopNetworkPolicy.ts`）

- **状态所有者**：`applyDesktopChromiumNetworkPolicies` 统一管理 `default-session`、`auto-updater`、`embedded-browser` 三个 Chromium Session 的代理与自定义 CA 策略。
- **规则**：将 `auto-updater` 的 `fallbackProxyMode` 从 `"direct"` 改为 `"system"`。
  - 当设置页 `httpProxy` 为空时，`autoUpdater.netSession` 跟随操作系统代理（Windows Clash/Mihomo/v2rayN 系统代理），无需用户重复填写代理地址即可访问 GitHub Releases；
  - 当设置页显式配置了 `httpProxy` 时，仍走 `fixed_servers` + `proxyBypassRules` 覆盖系统代理。

#### 1.3 Windows 无签名包验签加固（`packages/desktop/scripts/powershell-command.mjs`、`packages/desktop/src/main/autoUpdater.ts`）

- **根因**：Pi Zero 的 GitHub Releases 无商业 Authenticode 证书（`ZCODE_UPDATE_ALLOW_UNSIGNED_WINDOWS=true`），`latest.yml` 的 SHA-512 校验已由 `electron-updater` 强制执行。此前仍会在下载与安装两阶段重复调用 `powershell.exe`，且 30 秒超时与任意 `stderr` 即拒绝在 Defender 扫描大体积 `.exe` 或噪杂 PowerShell 环境下容易误失败。
- **规则**：
  - 严格模式（`allowUnsigned: false`）保持原有 fail-closed 行为不变；
  - 放行无签名模式（`allowUnsigned: true`）下：放宽 PowerShell 查询超时（90s），在进程正常退出且输出 JSON 合法时忽略非致命 `stderr`；若 PowerShell 返回明确的 `HashMismatch(3)` / `NotTrusted(4)` / 缺失主体仍拒绝；若 PowerShell 执行异常/超时则记录告警并回退放行（依赖已通过的 `latest.yml` SHA-512）；
  - 同一安装包在下载阶段通过无签名校验后记录已校验路径，安装阶段跳过重复 PowerShell 启动。

#### 1.4 Linux `pacman` / 非 AppImage 安全升级保护（`packages/desktop/src/main/autoUpdater.ts`）

- **状态流转**：

```text
GitHub Releases checkForUpdates() ──▶ update-available (保留通知与 release notes)
  ├── Windows NSIS / macOS / Linux AppImage (APPIMAGE 已设置)
  │     └── 原生 downloadUpdate() ──▶ update-downloaded ──▶ onBeforeQuitAndInstall() ──▶ autoUpdater.quitAndInstall()
  └── Linux pacman (resources/package-type === "pacman" 或 PacmanUpdater) 或非 AppImage Linux (!APPIMAGE)
        ├── 禁止后台 auto-download 自动弹浏览器
        └── 用户显式点击下载/安装 ──▶ 打开 GitHub Release 页面 (或定位已下载文件) via shell.openExternal / showItemInFolder
              （不关闭 Host/Agent，不调用 PacmanUpdater 的 pkexec / pacman -Sy --noconfirm，不进入重启恢复循环）
```

#### 1.5 本地生产构建默认项（`packages/desktop/scripts/run-production-build.mjs`、`packages/desktop/scripts/bundle.mjs`）

- **规则**：在未显式传入 `ZCODE_ENV=test` 或 `ZCODE_PREVIEW_IDENTITY=1` 时，生产构建与打包脚本自动默认 `ZCODE_ENV="production"` 与 `ZCODE_AUTO_UPDATE="1"`（保留显式 `ZCODE_AUTO_UPDATE=0`/空串覆盖能力）。
- 构建/打包启动时打印 `[build] env=... flavor=... autoUpdate=... updateProvider=...`，杜绝本地打包静默产出 `Pi Zero Preview` / 禁用自动更新的产物。

---

### Track 2：DSH 悬停展开对话大纲、深色反色修复、Pi Logo 统一与侧栏筛选

- **对话轮次大纲（`packages/ui/src/v4/ConversationTurnNavigator.tsx`）**：
  - 静息态在左侧边缘展示极简刻度条（当前轮次加粗加深，运行中/错误态带微弱状态点）；
  - 鼠标悬停刻度条（含约 120ms 关闭宽限防止移入卡片时闪烁）展开浮动圆角大纲卡片，列出全部对话轮次（左侧短刻度 + 单行截断提问文本、当前轮次加粗高亮、悬停中性灰胶囊、点击平滑滚动定位）；
  - 放宽容器可见宽度阈值（降至 `@min-[640px]/conversation`），打开右侧工作台面板时仍可正常使用。
- **深色自定义主题主按钮文字修复（`packages/ui/src/custom-appearance/styleEngine.ts`）**：
  - 与 `--color-primary-foreground: ${primaryFg};` 同步输出 `--color-foreground-inverse: ${primaryFg};`，修复深色自定义配色下发送按钮文字/箭头变黑不可见的问题。
- **Pi Logo 统一（`packages/ui/src/WindowsTopLeftLogo.tsx`、`packages/ui/src/root/RootStartupLoading.tsx`）**：
  - 将遗留 ZCode "Z" SVG 替换为统一几何 `π` Pi Zero 标识，更新 `aria-label="Pi Zero"`。
- **左侧栏行内筛选（`packages/ui/src/project-sidebar/`）**：
  - 在任务列表头部提供轻量紧凑的行内搜索/筛选输入框，支持就地按标题过滤任务而不必弹出全屏弹窗，保留既有操作行为。

---

### Track 3：输入栏人机工效、顶栏 Pi 动作与设置页清理

- **输入栏（`V4ComposerToolbar.tsx`、`contextUsage.tsx`、`ModelConfigSelect.tsx`）**：精炼上下文遥测显示、提供快捷 `/compact` 入口与一键切换思考强度（Thinking Level）。
- **工作区顶栏（`WorkspaceHeaderSections.tsx`）**：收敛并强化高频 Pi 动作入口。
- **设置页清理（`settingsPageHelpers.tsx`、`settingsSearchIndex.ts`、`PiPrimitives.tsx`、`PiUsageAboutSection.tsx`）**：清理残留非 Pi 入口与搜索索引，统一 Pi 设置原语与关于页信息展示。

---

### Track 4：Pi 运行时与扩展 UI 补齐

- **`/compact <customInstructions>` 全链路透传**：
  - `slashCommands.ts` → `SessionPane.tsx` → `piSessionCommands.ts` → `client.compact(instructions)` 保留可选压缩指令；
  - 当轮次正在运行（running/busy）时安全拦截并返回清晰提示，避免回合中途误触压缩。
- **Pi 扩展 UI RPC 补齐（`piStreamEventReducer.ts`、`piExtensionUiStateStore.ts`、`packages/ui/src/pi-conversation/`）**：
  - 订阅 `lastNotification` 并将 `ctx.ui.notify(...)` 映射为去重 Toast 提示；
  - 支持 `method === "set_editor_text"`（带单调递增序号的一次性消费命令），允许扩展预填输入框草稿。
- **活跃会话配置实时同步（`piConfigService.ts`、`piWorkspaceHub.ts`、`PiContextSection.tsx`）**：
  - 修改 `compaction.enabled`、`steeringMode` 或 `followUpMode` 后，除落盘 `settings.json` 外，向 `PiWorkspaceHub` 中活跃的 Pi RPC 会话以非阻塞方式实时下发 `setAutoCompaction` / `setSteeringMode` / `setFollowUpMode`，无需重启进程即刻生效。

---

## 3. 验收标准

1. **Track 1（打包与自动更新）**：
   - 执行 `pnpm run build:bootstrap` 与 Linux `dir --x64` 打包通过全部 `afterPack` 门禁（`injectHoistedRuntimeModulesIntoAsar`、`assertPackagedNativeResourcePolicy`、`assertPackagedNodePtyPrebuild`）；
   - `app.asar` 体积相比 v0.1.15 基线（`341.89 MB`）显著下降，且 `out/{main,host,preload}` 所需运行时依赖全部存在于 `app.asar`；
   - `desktopNetworkPolicy.ts` 中 `auto-updater` 使用 `fallbackProxyMode: "system"`；
   - `powershell-command.test.ts`、`run-production-build.test.ts`、`electronBuilderSecurity.test.ts`、`electronBuilderLinuxPackageTargets.test.ts`、`bundleMirrorFallback.test.ts` 全部通过；
   - Linux `pacman` / 非 AppImage 路径点击下载/更新时打开 GitHub Release 页面而不终止宿主或触发 `pacman -Sy`；Windows/macOS/AppImage 原生更新链路不受影响；
   - `run-production-build.mjs` 与 `bundle.mjs` 默认 `ZCODE_ENV=production` + `ZCODE_AUTO_UPDATE=1` 且打印 `[build]` 摘要行，显式 `ZCODE_ENV=test` 或 `ZCODE_PREVIEW_IDENTITY=1` 仍按原约定生效。
2. **Track 2 & Track 3（UI 体验与品牌）**：
   - 对话左侧刻度条悬停平滑展开完整轮次列表、点击跳转精准且侧栏开启时仍可见；
   - 深色自定义主题发送按钮文字/图标对比度清晰；
   - 窗口左上角与启动加载页统一显示 `π` Pi Zero Logo；
   - 侧栏行内筛选、输入栏快捷操作、顶栏动作与设置页清理交互正常且无 React Hooks 告警。
3. **Track 4（Pi 运行时）**：
   - `/compact <instructions>` 完整透传至 `client.compact(instructions)` 并在运行态安全拦截；
   - `ctx.ui.notify` 与 `set_editor_text` 正常投影并单次消费；
   - `compaction.enabled` / `steeringMode` / `followUpMode` 实时同步至活跃 Pi 会话；
   - 全部 7 个 Pi Vitest 套件与 `piSyncedProviderSettings.test.ts` 通过。
4. **工程门禁**：
   - `pnpm architecture:check --changed` 0 新增违规；
   - 修改文件 `pnpm exec oxlint` 0 错误、0 新增告警；
   - `pnpm typecheck` 通过；修改文件经 `pnpm exec oxfmt` 格式化。
