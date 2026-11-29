# Pi Zero 外观设置重构、自动更新检查与 Linux 体验打磨规格

## 1. 背景与目标

当前 Pi Zero（基于 ZCode 桌面壳 + 原生 `@earendil-works/pi-coding-agent`）已完成 P0/P1 去商业化减法并发布 Windows / Linux 安装包，但仍存在四个影响日常体验的缺口：

1. **外观设置割裂且冗长**：`settingsCodePreview.tsx` 将新做的 `CustomAppearanceSettings` 垂直硬堆在原版 ZCode「界面」「代码预览」与两张大预览卡上方，导致明暗模式重复（顶部无「跟随系统」）、字号分散在 3 处、顶部还原不完整、4 组配色强塞进 3 列网格歪斜留白、字体每行并排双输入框杂乱、高级配色与 CSS 默认展开造成信息过载、且主题预设不联动代码高亮主题。
2. **自动更新检查缺少显式可控开关与清晰状态展示**：桌面端后台虽然在启动和定时轮询时调用 `electron-updater`，但设置页没有独立的「自动检查更新」开关，且 GitHub 单通道 fork 仍展示已失效的「提前接收预览版」开关，也未展示当前版本与检查状态。
3. **Linux 桌面细节与发版链路不完整**：
   - `electron-builder.config.js` 的 `linux` 目标缺少显式 `desktop` 元数据（`Name`、`StartupWMClass`、`Comment`、`MimeType` 等），构建时产生 `desktopName` 告警并影响 Wayland/KDE/Hyprland 图标与窗口关联；
   - 渲染层本机字体扫描仅依赖 `window.queryLocalFonts()`，在部分 Linux/Wayland Electron 环境下会返回空或被拒绝，缺少 Electron 主进程 `fc-list` 兜底；
   - `.github/workflows/` 仅有 `release-windows.yml`，缺少 Linux 自动构建与发版工作流。
4. **核心 Pi 对话链路缺少端到端 fake-pi 生命周期回归测试**：需要一条快速、不依赖外网和真实模型密钥的自动化冒烟测试覆盖「建会话 → 流式回复 → 工具调用事件 → 中断 → 二次对话 → 切会话与清理」。

## 2. 产品规则与架构设计

### 2.1 外观设置重构（单一视图 + 4 分页 + 实时综合预览）

- **状态所有者（保持单写路径，不引入重复持久化）**：
  - `theme`（`system | zai-light | zai-dark`）、`uiFontSizePx`、`fontSmoothingEnabled`、`codePreviewSettings` 继续由宿主设置/Zustand `useAppStore` 唯一拥有，经 `AppearanceSectionContent` props 注入 `CustomAppearanceSettings`。
  - 个性化主题预设、设计语言、自定义色板、壁纸、三端字体、阅读宽度、自定义 CSS 继续由 `useCustomAppearanceStore` 唯一拥有。
- **顶部统一控制栏**：
  - 明暗模式统一为 3 档分段开关：`跟随系统 (system)` / `浅色 (zai-light)` / `深色 (zai-dark)`，移除旧版底部重复的「主题模式」下拉框。
  - 右侧提供「导入」「导出（文件名 `pi-zero-appearance-YYYY-MM-DD.json`）」「恢复默认」。点击「恢复默认」同时重置 `useCustomAppearanceStore` 与宿主外观设置（恢复默认主题模式、默认界面字号、默认代码预览配置）。
- **顶部紧凑「实时综合预览卡」**：
  - 在单个卡片内实时展示迷你用户消息气泡、AI 回复（含标题、正文、加粗、引用、行内代码）与真实语法高亮代码块（复用 `CodeBlock`），同步反映当前主题色板、设计语言圆角、字体栈、字号、行距、代码主题、行号与折行状态。
  - 移除底部冗长的两张重复代码预览卡片。
- **4 个清爽分页（Tab）**：
  1. **`theme`（主题与配色）**：
     - 主题设计语言与配色画廊（旗舰设计语言 + 原生与精选配色）。每套预设可声明推荐的浅色/深色代码高亮主题（`recommendedCodeThemes`）；点击预设应用时同步联动代码高亮主题（用户仍可在「阅读与代码」中手动改回）。
     - 配色微调面板**默认收起**，展开后采用 **2×2 均衡网格**（修复原 4 组放 3 列留白问题）；切换编辑「浅色方案 / 深色方案」时提供一键同步切换当前预览模式，避免盲调。
     - 背景壁纸与毛玻璃层保持清晰开关与 3 个参数滑块。
  2. **`typography`（字体与字号）**：
     - 「字号与平滑」卡片统一收口 3 处字号：**界面整体字号**（`uiFontSizePx`）、**聊天正文字号与行距**（`fonts.chat.fontSizePx` / `lineHeight`）、**代码字号**（`codePreviewSettings.fontSizePx`），以及 macOS 专属的字体平滑开关（保留 `data-testid="font-smoothing-switch"`）。
     - 「一键字体搭配」4 套预设补齐**当前命中高亮状态**。
     - 字体槽位将原并排的「下拉 + 输入框」收口为单个可搜索过滤 + 支持手动输入的组合选择器（Combobox），降低视觉噪音。
     - 本机字体扫描在 `window.queryLocalFonts()` 不可用或被拒时，自动回退到 `platform.listSystemFonts?.()`（Linux 通过 `fc-list` 异步枚举本机字体族）。
  3. **`reading-code`（阅读与代码）**：
     - 对话阅读宽度（预设档位 + 滑块 + 隐藏半高拉伸边界 + 宽屏仅拉宽代码/表格 + 思考与工具卡片紧凑排版）。
     - 代码高亮与显示设置（浅色代码主题、深色代码主题、显示行号、自动折行）。
  4. **`advanced`（高级 CSS）**：
     - 自定义样式表编辑器、快捷片段、重置与安全模式恢复开关（独立收纳，不再在主页面默认展开干扰普通用户）。
- **设置搜索联动**：
  - `AppearanceSectionContent` 读取 `SettingsSearchTargetContext`，当用户通过设置搜索定位到 `settings.themeMode`、`settings.uiFontSize`、`settings.fontSmoothing`、`settings.lightTheme`、`settings.darkTheme`、`settings.showLineNumbers`、`settings.wrapLongLines`、`settings.fontSize` 时，自动切换到对应 Tab 并高亮目标行。

### 2.2 自动更新检查（`autoCheckForUpdates`）

- **状态流与唯一所有者**：

```text
Settings UI (PiUsageAboutSection / SettingsPage)
  ── updateSharedSettings({ autoCheckForUpdates }) ──▶ setting.json (Host SettingService)
  ── syncAppSettings (IPC) ──▶ Main syncImmediateAppSettings
                                 └── setAutoCheckForUpdatesEnabled(enabled) (autoUpdater.ts)
                                       ├── enabled=true  → 启动检查 + 周期轮询 (15min / 2min)
                                       └── enabled=false → 停止自动轮询（保留手动检查）
```

- **Schema 与默认值**：
  - `packages/shared/src/validationAppSettings.ts` 与 `packages/shared/src/protocol.ts` 新增 `autoCheckForUpdates: boolean`，**默认 `true`**（开箱即启用自动更新检查）。
  - `PlatformChannels.GetAutoUpdatePreferences` 返回 `{ autoCheckForUpdates: boolean; autoDownloadAndInstallUpdates: boolean }`。
- **Main `autoUpdater.ts` 行为**：
  - `initAutoUpdater` 启动时读取 `settingService.get().autoCheckForUpdates`（默认 `true`）；为 `true` 时执行启动后台检查并开启周期轮询，为 `false` 时跳过启动自动检查与定时轮询。
  - 新增 `setAutoCheckForUpdatesEnabled(enabled, reason)`：从 `false` 切为 `true` 时立即开启轮询并在空闲态补查一次；从 `true` 切为 `false` 时立即清理轮询定时器。
  - 手动点击「检查更新」不受 `autoCheckForUpdates` 开关限制，始终可用。
- **设置页「用量与关于」（`PiUsageAboutSection.tsx`）**：
  - 展示当前应用版本号（`v{ZCODE_VERSION}`）与实时更新状态徽标（如「已是最新」「正在检查…」「发现新版本 vX.Y.Z」「下载中 XX%」「待重启安装」）。
  - 新增「自动检查更新」开关（对应 `autoCheckForUpdates`，默认开启），明确提示“启动时与后台定期检查 GitHub Releases 新版本”。
  - 保留「自动下载并安装更新」开关。
  - 当 `ZCODE_UPDATE_PROVIDER === "github"` 时隐藏无对应清单的「提前接收预览版更新」开关，避免误导用户。

### 2.3 Linux 桌面集成、字体枚举兜底与 GitHub 自动发版 CI

- **Linux `.desktop` 元数据**：
  - 在 `packages/desktop/electron-builder.config.js` 的 `linux` 配置中补充 `desktop` 桌面入口定义（`entry.Name`、`entry.StartupWMClass`、`entry.Comment`、`entry.Terminal`、`entry.MimeType`），修复构建期 `desktopName` 缺失告警并改善 KDE/Hyprland/Wayland 任务栏与启动器识别。
- **Linux 主进程系统字体枚举 IPC**：
  - 新增 `PlatformChannels.ListSystemFonts`（`zcode:list-system-fonts`），在 `IPlatformService` 增加可选方法 `listSystemFonts?(): Promise<string[]>`。
  - Electron Main 在 Linux 下异步执行 `fc-list : family`（超时保护、去重排序、异常静默返回空数组），供 `fontLoader.ts` 在 `window.queryLocalFonts()` 失败/为空时兜底。
- **Linux 自动打包工作流**：
  - 新增 `.github/workflows/release-linux.yml`：触发条件与 `release-windows.yml` 一致（`push` `v*` tag 与 `workflow_dispatch`），在 `ubuntu-latest` 上执行构建并产出 `AppImage` + Arch `.pkg.tar.zst` + `latest-linux.yml` + `SHA256SUMS-linux.txt`，校验产物后上传到同一 GitHub Release（`--clobber`，若 Release 尚不存在则自动创建）。

### 2.4 Fake-Pi 核心对话生命周期冒烟测试

- 新增 `packages/services/test/piSessionSmokeLifecycle.test.ts`，使用 fake-pi 子进程测试：
  1. 会话创建与发送消息后的流式增量输出（`message_update` / `text_delta`）；
  2. 工具调用生命周期事件（`tool_execution_start` → `tool_execution_end`）；
  3. 运行中主动 `abort` 中断并稳定回到 `idle`；
  4. 中断后的二次续聊成功完成；
  5. 多会话切换（同 workspace 另一会话独立创建与响应）与进程优雅释放。

## 3. 验收标准

1. **外观设置**：
   - 仅保留一套统一外观视图（顶栏 + 实时综合预览 + 4 个 Tab），不存在重复的明暗模式开关或底部孤立旧设置块。
   - 4 组配色采用 2×2 布局，默认收起；自定义 CSS 独立位于「高级 CSS」Tab。
   - 切换主题预设可联动代码高亮主题；点击「恢复默认」同时重置自定义外观与宿主外观设置。
   - 「字体与字号」Tab 同时可调界面字号、聊天正文字号/行距、代码字号，且一键搭配有激活高亮，组合选择器支持过滤与手动输入。
   - macOS 下 `data-testid="font-smoothing-switch"` 仍可正常切换；设置搜索命中外观项时自动切换对应 Tab。
2. **自动更新检查**：
   - `autoCheckForUpdates` 默认 `true`，关闭后停止后台自动轮询，开启后恢复轮询；手动检查更新始终可用。
   - `PiUsageAboutSection` 显示当前版本、实时状态徽标与「自动检查更新」开关，且 GitHub 单通道下不显示无效的预览版开关。
3. **Linux 桌面与 CI**：
   - `electron-builder.config.js` 包含完整 `linux.desktop` 元数据；`ListSystemFonts` IPC 在 Linux 下可异步返回去重后的系统字体列表。
   - `.github/workflows/release-linux.yml` 语法合法、步骤完整。
4. **验证门禁**：
   - `pnpm typecheck` 通过；
   - `pnpm lint` 通过（复核全部 React Hooks 诊断）；
   - `pnpm architecture:check --changed` 0 新增违规；
   - 全部 Pi 服务测试（含新增 `piSessionSmokeLifecycle.test.ts`）与受影响的工程测试通过；
   - 若执行本地构建/打包验证，报告真实产物与结果。
