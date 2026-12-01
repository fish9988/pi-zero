# Pi Zero v0.1.17 启动提速、检查点回退、行内批注、`!bash` 与侧边小聊规格

## 1. 背景与目标

基于 v0.1.16 前后端架构与竞品审计，Pi Zero v0.1.17 围绕“**启动与包体提速**、**无损回退与代码检查点**、**高频终端效率与零空转**、**上下文感知侧边小聊与审查闭环**”四条并行主线展开：

1. **Track 1 — 冷启动瘦身、按需懒加载与 Shiki 语法去重**（`packages/desktop`、`packages/ui`）
2. **Track 2 — 文件+对话双范围检查点、Pi v3 无损 DAG 分支树、行内代码批注与导出脱敏**（`packages/services`、`packages/ui`）
3. **Track 3 — Pi 原生 `!bash`/`!!bash`、自动重试倒计时与零子进程斜杠命令列表**（`packages/services`、`packages/ui`）
4. **Track 4 — 上下文感知多轮侧边小聊（`/btw`）、Diff 审查快捷操作与 `Cmd/Ctrl+K` Pi 命令面板**（`packages/ui`）

---

## 2. 四条主线设计

### Track 1：冷启动瘦身、按需懒加载与 Shiki 去重

> **硬约束**：用户日常高频使用 Office（Excel / Word / PPTX）、PDF、Markdown、HTML 文件预览，**必须 100% 完整保留全部预览功能**，仅通过 `React.lazy` + `<Suspense>` 将重型预览引擎移出冷启动首屏关键路径。

#### 1.1 启动页品牌统一（`packages/desktop/src/renderer/index.html`）

- 将 `#loading` 启动遮罩中的历史 ZCode `"Z"` SVG 路径替换为统一几何 `π` Pi Zero 标志，与 `RootStartupLoading.tsx` / `PiZeroEmptyStateLogo` 保持一致的 `viewBox`、描边和视觉比例。

#### 1.2 国际化文案按需动态分包（`packages/ui/src/i18n/localeMessages.ts`、`packages/ui/src/i18n/IntlProvider.tsx`）

- **根因**：此前 `localeMessages.ts` 静态导入全部 5 份语言表（`en-US`、`zh-CN`、`ja-JP`、`ko-KR`、`ru-RU`），使首屏 `IntlProvider` chunk 膨胀至 `2.98 MB`。
- **状态所有者**：`localeMessages.ts` 维护单一已加载语言缓存与在途 `Promise` 去重表；`ZCodeIntlProvider` 驱动当前 `locale` 的加载与上下文派发。
- **规则**：
  - 将 5 份语言表改为按 `locale` 动态 `import()`；日/俄/韩在加载时并发拉取 `en-US` 合并缺失 key 兜底；
  - 保留同步导出 `LOCALE_MESSAGES` 兼容 `ErrorBoundary.tsx`（预置 5 语 `appError.*` 与 `common.loading` 轻量兜底表，语言包加载后就地回填完整字典）；
  - 模块初始化时按 `localStorage` / `navigator.language` 预热当前单一活跃语言 chunk；切换语言时保留上一语言字典直至新语言 chunk 加载完成，避免界面闪出原始 key。

#### 1.3 Office / PDF / PPTX 预览按需懒加载（`packages/ui/src/previewPaneContent.tsx`）

- 将 `PreviewPaneOfficeContent`、`PdfPreviewContent`、`PptxPreviewContent` 从静态导入改为 `React.lazy()` + `<Suspense>`，保留既有全部 props、错误态、加载提示及 Office / PDF / PPTX / MD / HTML 预览能力。
- 未打开对应类型文件前，不再在首屏 `index.html` 预加载重型 Office / PDF / PPTX 引擎与胶水代码。

#### 1.4 设置页懒加载与移除 ZCode 冷启动迁移阻塞（`packages/ui/src/Root.tsx`、`packages/ui/src/root/WorkspaceSettingsLayer.tsx`）

- 将 `Root.tsx` 与 `WorkspaceSettingsLayer.tsx` 中的 `SettingsPage` 改为 `React.lazy()` + `<Suspense>`，将 `SettingsPage`（2,167 LOC）与 `pinyin-pro`（527 KB）及设置搜索索引移出冷启动关键路径。
- 移除 `Root.tsx` 中历史 ZCode `ensureProviderFamilyDomainMigration` 冷启动串行 RPC 与 `providerStartupSyncPending` 阻塞门禁，避免拖慢 `canRestoreWorkspaceSession`；本地 Pi 工作区与会话恢复直达首屏，模型视图仍在后台异步水合。

#### 1.5 Shiki 语法包单版本去重（`packages/desktop/vite.config.ts`）

- **根因**：根 `node_modules` 安装 `shiki@3.23.0`（`@pierre/diffs`、`@streamdown/code`），而 `packages/ui/node_modules` 安装 `shiki@4.0.2`，导致 Vite 在 `out/renderer/assets/` 打出两份完整 `@shikijs/langs` / `@shikijs/themes`（575 组重复 chunk，约 `9.64 MB` 冗余 JS）。
- **规则**：在 `packages/desktop/vite.config.ts` 的 `resolve.dedupe` 对齐 `shiki`、`@shikijs/core`、`@shikijs/langs`、`@shikijs/themes`、`@shikijs/engine-javascript`、`@shikijs/engine-oniguruma`，使桌面 renderer 仅打包单一版本 Shiki 语法与主题。

```text
冷启动流程：
index.html (π splash)
  ──▶ main.tsx (仅预热当前 1 份 locale chunk，不含 SettingsPage / Office / PDF / 重复 Shiki)
        ──▶ Root (不再阻塞于 ZCode providerFamilyDomainMigration)
              ──▶ 恢复工作区与 Pi 会话（首屏可输入）
              └── 用户打开设置 / Office / PDF / PPTX 时按需 React.lazy 加载对应 chunk
```

---

### Track 2：文件+对话双范围检查点、Pi v3 无损 DAG 分支树、行内批注与导出脱敏

- **双范围检查点回退（`IGitCheckpointService` → `PiWorkspaceHub` / `PiSessionController` / `PiAgentService`）**：
  - 在 `startFreshTurn` 前按 `(sessionId, turnRowId / userEntryId)` 记录 Git 检查点（非 Git 工作区或服务不可用时安全降级）；
  - 实现 `conversationFileRewindPreviewV4`（基于 `diffCheckpoints`）并在 `editUserQuery` / `rewind` 中支持 `rewindFiles`，使 `ConversationFileRewindDialog` 可预览变更/冲突文件并选择「同时回退文件与对话」或「仅回退对话」。
- **Pi v3 无损分支树 DAG 与首消息修复（`piSessionTreeAndExport.ts`、`piRuntimeAndEcosystem.ts`、`PiBranchTreeDialog.tsx`）**：
  - 修复 `cutLine === null` 回退首条用户消息时误清空 header / metadata 的数据丢失缺陷；
  - 支持 `setEntryLabel` 写入 Pi v3 `label` 节点，为树节点补充 `depth` / `childCount` / `isOnActiveBranch` / `siblingIndex` / `siblingCount`；
  - 主操作切换为无损 `switchBranch`（保留兄弟分支历史），破坏性截断收敛为显式次级「永久修剪」操作；`PiBranchTreeDialog` 升级为缩进 DAG 分支视图与标签编辑/筛选。
- **行内代码批注与 AI Commit 文案（`piAttachmentStore.ts`、`piSessionController.ts`、`piAgentService.ts`）**：
  - 启用 `supportsConversationQuoteComment: true`，将 `input.conversationQuotes`（路径、行范围、代码片段、批注）序列化为 `<code_review_comments>` 前缀注入 Pi prompt；
  - 通过单次 `pi -p --no-session --no-tools` 实现 `generateWorkspaceText`，恢复 Git 提交信息自动生成。
- **敏感凭据脱敏**：
  - 在 `/export` HTML 导出与 `/btw` 输出上统一应用 `redactAgentDiagnosticSecrets`，防止泄露 API Key / Bearer Token。

---

### Track 3：Pi 原生 `!bash`/`!!bash`、自动重试倒计时与零子进程命令列表

- **`!cmd` / `!!cmd` 本地 Shell 直连（`piSessionCommands.ts`、`ConversationComposer.tsx`）**：
  - 在 `dispatchPiSendText` 识别单条 `!cmd`（结果进入上下文，`excludeFromContext: false`）与 `!!cmd`（零 Token 不进上下文，`excludeFromContext: true`），直接调用 `client.bash(command, excludeFromContext)` 并投影为本地命令输出行，不触发 LLM 回合；
  - `stop` 命令同步尽力调用 `client.abortBash()` 与 `client.abortRetry()`；
  - 输入栏以 `!` / `!!` 开头（非代码块围栏）时展示轻量状态胶囊区分上下文策略。
- **消除 `probeDynamicPiCommands` 15 秒冷启动子进程风暴（`piConfigService.ts`、`piModelSync.ts`）**：
  - 斜杠命令列表直接从内置 Pi 命令 + 磁盘技能（`~/.pi/agent/skills`、`<cwd>/.pi/skills`）+ 提示词模板（`prompts/*.md`）零子进程构建；
  - 仅在工作区已有活跃 `PiRpcClient` 时查询动态扩展命令（并带在途并发合并与缓存），彻底消除空闲/草稿页反复拉起 `pi --mode rpc --no-session` 子进程。
- **`auto_retry` 首轮可见、倒计时与一键取消（`ConversationTurnGroup.tsx`）**：
  - 移除 `attempt >= 3` 隐藏阈值，从第 1 次重试起展示脱敏错误原因、`nextRetryAt` 实时逐秒倒计时与「取消重试」按钮（触发 `stop` → `abortRetry()`）。

---

### Track 4：上下文感知多轮侧边小聊、Diff 审查快捷动作与 Pi 命令面板

- **上下文感知多轮侧边小聊（`PiBtwPopover.tsx`、`PiConversationControls.tsx`）**：
  - 支持默认开启的「携带主对话上下文」开关（自动拼装当前活跃会话近期轮次的精简摘要）；
  - 按 session 持久化多轮 Q&A 历史并提供清空按钮；
  - 为回复提供「复制 / 填入主输入框」与「转为独立会话」快捷操作。
- **Diff 审查卡片快捷操作（`GitPaneChangeCard.tsx`、`GitPane.tsx`）**：
  - 在变更文件卡片增加一键「批注发给 Pi」按钮，直接写入 `codeCommentPreviewStore` 或聚焦输入栏并带入文件上下文；若底层 `gitService` 已暴露文件还原能力，提供带确认保护的撤销入口。
- **键盘优先 Pi 命令面板（`quickPickCommands.ts`）**：
  - 在 `Cmd/Ctrl+K` 注册高频 Pi 原生动作（分支树 `/tree`、侧边小聊 `/btw`、压缩上下文 `/compact`、导出 HTML `/export`、模型与凭据设置、扩展与技能设置、外观与主题设置），移除遗留 ZCode 社区/反馈死入口。

---

## 3. 验收标准

1. **Track 1（启动瘦身与去重）**：
   - `packages/desktop/src/renderer/index.html` 启动遮罩显示几何 `π` Pi Zero Logo；
   - `pnpm run build:bootstrap` 后对比 `packages/desktop/out/renderer/`：
     - 5 份 locale 拆分为独立动态 chunk，不再全部打入首屏 `IntlProvider` chunk；
     - `SettingsPage` 与 `pinyin-pro` 移出首屏 eager payload，点击打开设置页仍完整可用；
     - Office / PDF / PPTX 预览组件改为 `React.lazy` 按需加载，打开 Excel / Word / PPTX / PDF / MD / HTML 文件预览功能 100% 保留；
     - `out/renderer/assets/` 中 Shiki 语法/主题仅保留单一版本，消除双份重复 chunk；
   - `Root.tsx` 不再等待 `ensureProviderFamilyDomainMigration` 阻塞工作区会话恢复。
2. **Track 2（检查点、分支树、批注与脱敏）**：
   - `packages/services/test/piCheckpointAndTree.test.ts` 与全部既有 Pi Vitest 套件通过；
   - 首条用户消息回退保留 header/metadata；`/export` 与 `/btw` 脱敏 `sk-...` / `Bearer ...`；`conversationQuotes` 注入 prompt 且 `IGitCheckpointService` 预览/回退正常。
3. **Track 3（`!bash`、重试倒计时与零子进程命令列表）**：
   - `packages/services/test/piBashAndRetry.test.ts` 与全部既有 Pi Vitest 套件通过；
   - `!` / `!!` 正确区分 `excludeFromContext`，`stop` 触发 `abortBash`/`abortRetry`，空闲工作区 `listSlashCommands` 零子进程启动，`auto_retry` 第 1 次即显示倒计时与取消按钮。
4. **Track 4（侧边小聊、Diff 审查与命令面板）**：
   - `/btw` 支持主对话上下文开关、多轮历史、复制/填入/转独立会话；
   - Git 变更卡片一键批注发给 Pi 正常联动；`Cmd/Ctrl+K` 暴露 Pi 原生动作且无遗留死入口。
5. **工程门禁**：
   - `pnpm architecture:check --changed` 0 新增违规；
   - 修改文件 `pnpm exec oxlint` 0 错误、0 新增 React Hooks 告警；
   - `pnpm typecheck` 通过；所有改动文件经 `pnpm exec oxfmt` 格式化。
