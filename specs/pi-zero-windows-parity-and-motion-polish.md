# Pi Zero Windows Parity & Tactile Micro-Animations Spec

## 背景与目标

基于 `v0.1.17` 实测反馈与全仓源码审计，本次迭代聚焦两个核心目标：

1. **Windows 端与 Linux 端功能对齐（尤其是 `/` 命令与插件自带 `/` 命令）**：
   - 修复 `ac88a9d4` zero-spawn 优化后，空闲/未唤醒态下扩展与插件自带 `/` 命令缺失且被 5 分钟缓存锁死的问题；
   - 修复 Windows 路径盘符大小写、斜杠、`workspaceIdentity` 透传、`USERPROFILE`/`HOME` 分叉、`ELECTRON_RUN_AS_NODE` ABI 不匹配、托管运行时未注入、`npm.cmd` 拉起、文件树与编辑器路径等一系列 Windows 端高频 Bug。
2. **克制而舒适的微动效体系（Tactile Operational Motion）**：
   - 在严格遵循 `DESIGN.md`（冷静、高密度、操作优先，兼顾 Zai Light / Zai Dark 与 Highspeed 隔离）和 `prefers-reduced-motion: reduce` 的前提下，加入输入框打字微反馈、聚焦轻抬、发送/停止形变与发射动效、斜杠菜单滑块高亮、折叠箭头修复、消息轻入、回底按钮弹性显隐、复制变勾与柔和浮层/Toast/侧边栏/Tabs 过渡。

---

## 一、Windows `/` 插件命令与运行时修复规格

### 1.1 动态 `/` 命令发现、缓存与实时刷新（状态所有者与时序）

```text
PiModelCatalog.runProbe() ──(复用已有 --no-session 进程调用 get_commands)──► 全局命令种子
                                                                                    │
SlashCommandPlugin(workspacePath, workspaceIdentity)                                │
  └─► usePiSlashCommands ──► IPiConfigService.listSlashCommands ◄───────────────────┤
                                     │                                              │
        ┌────────────────────────────┼────────────────────────────┐                 │
        ▼                            ▼                            ▼                 │
  [1] 实时活体 PiRpcClient       [2] 零子进程磁盘静态扫描       [3] 静态包/扩展兜底   │
  (PiWorkspaceHub 按             (skills + prompts +            (settings.json       │
   workspaceIdentity 或           package pi.* + 静态            extensions/packages)│
   normalizeWorkspacePathKey      registerCommand 提取)                              │
   查找)                                                                             │
        │                                                                            │
        └── PiSessionController 首次 attach / /reload 重启 ──► 使 slashCache 失效 ───┘
                                                           ──► 广播 onDidChange({ area: "resources" })
```

- **唯一缓存所有者**：`PiConfigService` 持有 `slashCache`，缓存键使用 `workspaceIdentity?.trim() || normalizeWorkspacePathKey(workspacePath, platform) || "__global__"`。
- **不污染缓存**：当查询时未获取到 live client 且 catalog 全局命令尚未就绪时，仅使用短 TTL 或在 `PiModelCatalog` 首次 probe 完成 / live client `attachClient` / `restartSessionRuntime` (`/reload`) 时自动失效并触发 `onDidChange({ area: "resources" })`。
- **`workspaceIdentity` 透传**：`SlashCommandPlugin` → `usePiSlashCommands` → `IPiConfigService.listSlashCommands` → `PiAgentService.listDynamicCommands` → `PiWorkspaceHub.findLiveClientForWorkspace` 全链路透传可选 `workspaceIdentity`，查找顺序为 `resolveWorkspaceKey` 精确命中 → `normalizeWorkspacePathKey` 归一化回退。

### 1.2 Windows 路径、环境与进程拉起修复

- **`resolvePiAgentDir` & `collectSearchDirs`**：在 `win32` 下优先读取 `USERPROFILE` / `os.homedir()`（忽略 MSYS/Git Bash 注入的 POSIX `/c/...` 形式 `HOME`），并对 `PI_CODING_AGENT_DIR` 中的前导 `~` 做展开。
- **Windows `discoverPi` Node 运行时**：解析 `pi.cmd` → `cli.js` 后，优先使用同级或 `PATH` 中已验证的 `node.exe`（避免 Electron ABI 导致扩展原生 `.node` 加载失败或子进程误起 GUI 窗体），无系统 `node.exe` 时回退 `ELECTRON_RUN_AS_NODE=1`。
- **托管 Pi 运行时透传**：`packages/services/src/node.ts` 统一解析 `resolveDefaultManagedRuntimeDir()`，传入 `PiModelCatalog`、`createPiAgentService` 与 `createPiConfigService`（并在 `discoverPi` 提供默认回退）。
- **`npm` 运行时安装器**：`resolveNpmCliLaunch` 在 Windows 下支持 `npm.exe` 完整路径、解析 `npm.cmd` 中的 `npm-cli.js`，最后兜底经 `%ComSpec% /d /s /c` 执行而非裸 `spawn("npm", ..., { shell: false })`。
- **`/` 命令拦截防误伤**：
  - `parsePiLocalSlashCommand` 仅拦截无参数的裸 `/mcp` 且当前无已注册扩展 `/mcp` 时打开设置；带参数 `/mcp <args>` 或插件注册了 `/mcp` 时直接转发 Pi RPC；`mergePiSlashCommands` 允许扩展 `/mcp` 覆盖被禁用的内置 `mcp`。
  - 当检测到当前命令已由 Pi 扩展注册（或处于 Pi 运行时且无 ZCode Goal 支持）时，不再被旧 `/goal` / `/target` 拦截器抢占。
- **Pi 运行时 Windows 健壮性**：
  - `piSessionRewind.ts` 复用 `enqueuePiFileWrite` + `atomicWritePiFile`（Windows 下队列表键小写化，带 `EBUSY`/`EPERM` 重试）。
  - `runFirstInput` 对首条 `!cmd` / `!!cmd` 与后续消息保持一致，走本地内联 bash 路径。
  - `runPiSmartRename` 与 `/btw`：监听 `"close"` 而非 `"exit"`，使用 `StringDecoder("utf8")` 解码，透传 `PI_CODING_AGENT_DIR`；Windows 上对超大 prompt 安全避免 32KB `CreateProcessW` 参数上限（若 `pi -p` 支持 stdin 则经 stdin 传递，否则安全截断/处理）。
  - `piAttachmentStore.ts` 与 `piTurnCheckpointManager.ts` 在 `win32` 下路径比较大小写不敏感；`buildSafePiPackageArgs` 允许本地路径包含空格（因 `shell: false`）。
  - `piSkillsPromptsStore.ts` 统一 `\` → `/` 与 Windows 大小写不敏感匹配，支持符号链接 `.md`、大小写 `.MD`、嵌套 `SKILL.md` 及向上扫描 `.agents/skills`。

### 1.3 Windows 桌面端、终端与前端路径修复

- `packages/ui/src/workspace-file-tree/model.ts`：由 `workspacePath` 推导路径分隔符，修复 Windows 下已删 Git 文件在子目录消失的问题；Windows 盘符路径比较大小写不敏感。
- `packages/ui/src/ToolCallBlocks/renderers/read.tsx`：统一使用 `@/lib/path.js` 的 `isAbsoluteFilePath`、`getPathLeaf`、`joinFilePath`，避免 Windows 绝对路径被重复拼接。
- `packages/ui/src/lib/path.ts`：`toFileUrl` 先判断 `UNC_PATH_RE` 再判断 `startsWith("/")`，修复 `\\wsl.localhost\...` 生成四斜杠 URL 的死代码 Bug。
- `packages/desktop/src/main/openInEditor.ts`：Windows GUI 编辑器改用 `spawn(..., { detached: true, stdio: "ignore" }) + unref()`，优先 `.exe` 而非 `.cmd`，探测命令加 `windowsHide: true`，`showItemInFolder` 前先 `win32.normalize`。
- `packages/services/src/git/providers/gitCommandProvider.ts` & `runtimeLoginShellEnvCapture.ts`：使用 `StringDecoder("utf8")` 避免跨 chunk 汉字乱码。
- `packages/services/src/terminal/terminalService.ts`：拆分 `PATH` 时去除外层双引号以正确发现 `pwsh.exe`。
- `packages/desktop/src/preload/index.ts` & `desktopMainIpcPlatform.ts`：对齐 Windows 自定义标题栏右侧固定 padding（移除多余 `/ zoomFactor` 除算），并为原生打开文件/目录对话框绑定所属 `BrowserWindow` 父窗口。

---

## 二、微动效体系规格（Tactile Operational Motion）

### 2.1 设计原则与性能护栏

- 遵循 `DESIGN.md`：冷静、利落、低延迟（`120ms–240ms`），仅使用 GPU 合成属性（`transform`、`opacity`、SVG `stroke-dasharray`），不引入 `transition-all`，不干扰高频 token 流式输出 `[data-zcode-reveal]` 与虚拟列表测量。
- 严格支持 `prefers-reduced-motion: reduce`（CSS 媒体查询归零 + `motion/react` `useReducedMotion()`）。
- 隔离 Highspeed 模式紫光（`[data-highspeed-composer="true"]` 不叠加普通聚焦阴影）。

### 2.2 动效清单

1. **统一 Token（`styles.css` + `packages/ui/src/motion/tokens.ts`）**：`--zcode-duration-{micro,fast,base,enter}`、`--zcode-ease-{out,spring,in}`、`--shadow-composer-focus`（覆盖 `:root` / `.dark` / `.theme-zai-light` / `.theme-zai-dark`）。
2. **输入区“输入小动画”与斜杠面板**：
   - 输入框 `:focus-within` 柔和抬升阴影；placeholder 柔和淡入位移；
   - 零 React 重渲染的键入微脉冲（节流 ~110ms，通过 ref/WAAPI 或 DOM 属性驱动输入区微光/呼吸条，对 `recordInputLag` 零额外开销）；
   - `.prompt-mention` 行内标签、拖拽浮层、附件芯片、`!`/`!!` 内联 bash 胶囊弹性进出场与平滑上传进度环；
   - 发送按钮就绪弹性弹起、发送向上发射动效、发送↔停止图标 `AnimatePresence mode="popLayout"` 形变；
   - 斜杠/`@` 面板底部锚定轻弹进入 + 单个 GPU 合成平滑追踪选中行高亮胶囊。
3. **对话区与折叠块**：
   - 修复 `ToolSummaryRow` 与 `reasoning` 折叠箭头 `transition-transform transition-opacity` 覆盖 Bug；优化 `CollapsibleContent` 展开曲线；
   - 新发用户气泡首次入场滑入（仅标记新发 live-tail `turnId`，不干扰历史滚动）；`ChatLoadingOrbs` 柔和上浮淡入；
   - 回到底部按钮 `AnimatePresence` 弹性显隐；
   - 共享 `CopyStateIcon` 复制→对勾形变微动效。
4. **控件、浮层、Toast、侧边栏与 Tabs**：
   - `Button` 微按压反馈（`active:scale-[0.97]`，不含 `transition-all`）；`Switch` 弹性滑块；
   - Radix 浮层（Popover / Dropdown / ContextMenu / Select / Dialog）细腻缩放淡入；`ToastMessageView` 利落弹簧入场；
   - 侧边栏激活任务左侧 2.5px 竖条微缩展 + 过滤栏 `grid-template-rows` 平滑展开；
   - `Tabs` 移除 `transition-all`，加入轻量平滑活动指示器。

---

## 三、验收标准

- `pnpm typecheck` 通过（0 error）。
- `pnpm lint`（含 Oxlint `react/exhaustive-deps` & `react/rules-of-hooks`）通过，无新增告警/错误。
- `pnpm architecture:check --changed` 通过（0 new violations）。
- Pi 运行时 & Windows 专项 Vitest 回归测试全部通过。
- 本地 Web/UI 视觉核验确认在 Zai Light / Zai Dark 主题下动效流畅自然、无布局抖动、无回退回归。
