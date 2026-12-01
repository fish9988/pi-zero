# Pi Zero 对话流式呈现、排版与运行时性能精修规格

## 1. 背景与问题

基于 v0.1.14 的真实运行截图、端到端链路追踪与全栈审计，确认以下 6 项直接影响对话可读性、流式体感与运行时响应速度的缺陷：

1. **流式最终正文被关进「正在思考」定高过程窗，结束后瞬间弹出**：
   - `PiEventProjector` 与 `PiDeltaCoalescer` 正常按 ~24ms 推送 `assistantText` 的 `row.delta`，但 `buildConversationTurnWorkSegments` 仅在 `segmentCompleted`（即 `!options.isRunning`）或存在终态 `actions` 时才将尾行 `assistantText` 提升为 `visibleAssistantTextRow`。
   - v0.1.8 引入定高可滚动过程窗（`BoundedProcessScrollList`，`max-h-[340px]` + 左竖线 + 底部渐隐遮罩）后，只要本轮此前包含任何思考或工具步骤，流式最终正文就会被整体吞进 `segmentHistoryRows` 并在 340px 过程窗内输出，直到 `agent_end` 将 `isRunning` 翻为 `false` 才从过程窗卸载并重挂到主正文区。
   - 同时 `summarizeWorkProcess` 未将流式 `assistantText` 计为 `activeRow`，导致思考已结束并开始流式答复时，顶部过程栏仍停留在「正在思考」。
2. **完成态过程窗头信息过于贫乏，且过程窗内禁用连续探索工具折叠**：
   - `AssistantHistoryStatus` 在完成态仅展示裸步数与耗时，隐藏了读取/编辑/执行分类分布与中途失败工具数。
   - `ConversationAssistantWorkContent` 在 `useProcessWindow` 模式下绕过了 `groupConsecutiveAssistantSummaries`，导致连续只读/检索工具平铺展开、过早触发 40 项窗口裁剪。
3. **对话代码块主题样式失配且「显示代码行号」未接通**：
   - `styleEngine.ts` 与预设 CSS 面向 `[data-streamdown="code-block"]` 编写圆角、边框与顶栏着底规则，但 `message.tsx` 渲染的自研 `<CodeBlock>` 未输出该属性，导致主题样式命中 0 个节点。
   - 外观设置中的「显示代码行号」未透传给对话 `<CodeBlock>`，也未纳入 `buildMessageStreamdownRenderKey`。
4. **聊天正文排版渗入工具卡与思考过程、`wideCodeBlocks` 终态跳变与 `compactProcessCards` 误伤运行态**：
   - 排版 CSS 绑定在通用的 `[data-conversation-selectable="true"]` 上，将衬线体与大行距渗漏到 `ReasoningContent` 与 `ToolCallBlock`。
   - `wideCodeBlocks` 的直系子选择器未兼容 Streamdown 流式包装层且漏掉 `h1`–`h6`，造成流式结束时正文宽度突变。
   - `compactProcessCards` 将 `[data-work-process-header="running"]` 一并压暗至 `0.86` 透明度。
5. **对话边缘拖拽调宽手柄首次无响应、锁死设置项且宽屏下遮挡左侧目录**：
   - 拖拽时写入的内联 `--zcode-chat-max-width` 在 `finishDrag` 后未清理，持续压过样式表规则导致设置页预设与滑块失效；从默认宽（`null`）首次拖拽时因规则受 `chatMaxWidthPx !== null` 门控而无实时反馈；自定义宽度未在 `@container conversation (width >= 864px)` 保留左侧 `ConversationTurnNavigator` 安全让位。
6. **Pi 运行时非 Bash 工具无流式预览、部分参数缺失与高频热路径开销**：
   - `piToolReducer.ts` 在 `tool_execution_update` 中仅处理 `Bash`，丢弃 MCP 与自定义扩展工具的 `partialResult` 流式预览；`extractPartialPiToolArgs` 缺少 `url`/`filePath`/`cmd`/`script`/`title`。
   - `PiEventProjector.commitDeltas()` 逐 token 切片重建 `snapshot.rows.window`；`hydratePiClientInitialState` 在模型目录已热启动时仍同步阻塞调用 `getAvailableModels()`；`PiSessionIndexScanner.scanWorkspace()` 退化为全桶 `stat()`。

## 2. 状态所有者、时序与边界

### 2.1 流式呈现与过程窗分组（单写路径，不改协议）

- **唯一事实源**：`PiEventProjector`（服务端/本地 Host）产出 V4 `ConversationSnapshot` / `ConversationDelta`，`useConversationProjection` 维护前端行缓冲。
- **纯视图派生**：`conversationTurnRenderUnits.ts` 保留 `latestAssistantTextRow` **仅在终态（`!isRunning`）或存在行级动作时设置**，确保操作栏、整轮复制、预览卡片与 PPTX 自动打开不会在中途闪烁。
- **渲染位提升**：`buildConversationTurnWorkSegments` 负责将尾部非空 `assistantText` 提升为 `visibleAssistantTextRow`，使正文在 `flowItems` 中以稳定的 `assistantText:${rowId}` 键外置流式渲染。

```mermaid
sequenceDiagram
  participant Pi as Pi RPC / Projector
  participant Delta as desktop-continuous / web-remote-replayable
  participant Seg as buildConversationTurnWorkSegments
  participant UI as ConversationTurnGroup

  Pi->>Delta: thinking_end + tool_execution_end (turnHeader.state="running")
  Delta->>Seg: rows = [reasoning(complete), toolCall(success)]
  Seg->>UI: visibleAssistantTextRow=undefined, history=[reasoning, toolCall]
  Note over UI: BoundedProcessScrollList 展示步骤与过程头

  Pi->>Delta: text_start + text_delta ("今日热点...")
  Delta->>Seg: rows = [..., assistantText(streaming, non-empty)]
  Seg->>UI: visibleAssistantTextRow=assistantText, latestAssistantTextRow=undefined
  Note over UI: 正文在过程窗外直接流式渲染(无操作栏/预览卡)，过程头切换为「正在整理回复」

  opt 模型随后发起新工具调用
    Pi->>Delta: toolcall_start
    Delta->>Seg: rows = [..., assistantText, toolCall(inputStreaming)]
    Seg->>UI: visibleAssistantTextRow=undefined
    Note over UI: 中间正文自动回收入过程窗，过程头切回工具状态
  end

  Pi->>Delta: agent_end (turnHeader.state="completedSuccess")
  Delta->>Seg: isRunning=false
  Seg->>UI: visibleAssistantTextRow=latestAssistantTextRow=assistantText
  Note over UI: 同 key 零重挂就地升级为终态正文，过程窗收起为「已完成 N 步 · 分类摘要 · 用时 X (+ 失败徽标)」
```

- **双链路一致性**：`desktop-continuous`（实时增量流）与 `web-remote-replayable`（断线重连/快照恢复）消费同一份 V4 行序列与同一纯投影函数，运行态与恢复态展示完全一致，不引入额外协议字段或持久化格式变更。

## 3. 详细改动设计

### 3.1 流式正文外置与过程窗防横溢（`conversationTurnWorkSegments.ts`, `ConversationTurnGroup.tsx`）

- `buildConversationTurnWorkSegments`：当 `lastSegmentFlowRow` 为 `assistantText` 且 `segmentCompleted || lastSegmentFlowRow.text.trim().length > 0` 时，将其设为 `visibleAssistantTextRow`。空白占位 `text_start` 或工具前纯空白片段保持在历史内不外露；后续出现 `toolCall` 时中间正文自然回收进 `segmentHistoryRows`。
- `BoundedProcessScrollList`：在滚动容器上补充 `overflow-x-hidden`，避免宽内容在定高过程窗内触发横向滚动条。

### 3.2 过程窗状态汇总、分类统计、错误徽标与连续分组（`conversationAssistantWorkItems.ts`, `ConversationTurnGroup.tsx`）

- `WorkProcessSummary` 扩展字段：`readCount`、`editCount`、`runCount`、`errorCount`。
- `summarizeWorkProcess(rows, locale, options)`：
  - 将 `row.kind === "assistantText" && row.state === "streaming"` 识别为 `activeRow`（不增加 `stepCount`）；
  - 支持 `options.isDraftingResponse`，当过程窗内所有推理与工具均已结束且外置正文正在流式输出时，返回「正在整理回复 / Drafting response」；
  - 复用 `getAssistantSummaryToolCategory` 汇总读取（`explore`）、编辑（`change`）、执行（`run`/`session`）次数，并统计 `toolCall (status === "error")` 与 `subagent (status === "failed")` 的 `errorCount`。
- `AssistantHistoryStatus`：
  - 完成/中断态在主文案旁展示紧凑分类统计（仅输出非零项，如 `读取 6 · 编辑 2 · 执行 3`）；
  - 当 `errorCount > 0` 时展示高辨识度语义失败徽标（`border-destructive/30 bg-destructive/10 text-destructive`，`N 项失败 / N failed`）。
- `ConversationAssistantWorkContent`：在 `useProcessWindow` 模式下同样执行 `groupConsecutiveAssistantSummaries(items)`，并在 `BoundedProcessScrollList` 内按分组渲染与按需窗口切片，复用 `useContinuousGroupKeys` 保持展开态与 DOM 身份稳定。

### 3.3 代码块主题样式与行号开关（`code-block.tsx`, `message.tsx`）

- `<CodeBlock>` 外层容器显式输出 `data-streamdown="code-block"`，接通 `styleEngine.ts` 与快捷 CSS 预设中的圆角、边框和顶栏样式。
- `message.tsx` 向 `<CodeBlock>` 透传 `showLineNumbers={codePreviewSettings.showLineNumbers}`，并将该布尔值加入 `buildMessageStreamdownRenderKey`。

### 3.4 正文排版隔离、`wideCodeBlocks` 与 `compactProcessCards`（`ConversationRowView.tsx`, `styleEngine.ts`, `LiveAppearancePreviewCard.tsx`）

- 在 `AssistantTextRowView` 正文包装层（及 `LiveAppearancePreviewCard` 预览正文容器）标记 `data-conversation-markdown="true"`，将字体族、字号、行高、加粗、引用块、行内代码与链接规则限定到正文与用户输入气泡/输入框，隔离 `ToolCallBlock` 与 `ReasoningContent`。
- `wideCodeBlocks` 规则改为 `[data-zcode-wide-code="true"] [data-conversation-markdown="true"] :is(p, ul, ol, blockquote, h1, h2, h3, h4, h5, h6)` 并排除 `pre`、`table`、`[data-streamdown="code-block"]` 后代。
- `compactProcessCards` 排除 `[data-work-process-header="running"]`。

### 3.5 边缘调宽手柄与左侧目录防重叠（`styleEngine.ts`, `ChatWidthResizeHandle.tsx`）

- 始终输出 `:root[data-zcode-custom-width="true"]` 对话最大宽度规则，并在 `@container conversation (width >= 864px)` 保留 `calc(100% - 6rem)` 安全宽度避免与左侧 `ConversationTurnNavigator` 重叠。
- `ChatWidthResizeHandle` 在默认宽度首次拖拽时即时设置 `data-zcode-custom-width="true"`；`finishDrag` 写入 store 后移除内联 `--zcode-chat-max-width`，恢复设置页控制权。

### 3.6 Pi 运行时流式工具预览与热路径优化（`packages/services/src/pi-runtime/`）

- `piToolReducer.ts`：解除 `tool_execution_update` 的仅 Bash 限制，为 MCP 与自定义扩展工具投影 `outputPreview`。
- `piToolMapper.ts`：`extractPartialPiToolArgs` 增补 `url`、`filePath`、`cmd`、`script`、`title`。
- `piEventProjector.ts`：`commitDeltas()` 标记快照窗口脏位，`getSnapshot()` 懒构建 `rows.window`，对外返回语义不变。
- `piModelSync.ts`：`hydratePiClientInitialState` 在 `PiModelCatalog` 已有可用缓存时跳过阻塞式 `getAvailableModels()` RPC。
- `piSessionIndexScanner.ts`：`scanWorkspace()` / `findBySessionId()` 优先扫描目标工作区目录，必要时再回退全量扫描。

## 4. 验收标准

1. **流式正文呈现**：包含思考/工具调用的多步回合中，最终回答从首个非空 token 起即在过程窗外主正文区流式渲染，不再被限制在 340px 过程窗内；过程头同步切换为「正在整理回复 / Drafting response」；回合结束时正文零跳变/零重挂，操作栏与预览卡仅在终态出现；中间叙述后若继续调用工具，中间叙述自动回收入过程窗。
2. **过程窗信息与分组**：完成态过程头展示紧凑工具分类计数，中途存在工具/子代理失败时显示清晰失败徽标；连续只读/检索工具在过程窗内正常成组折叠。
3. **外观与交互**：聊天代码块命中 Claude/M3 圆角与顶栏样式，切换「显示代码行号」实时生效；衬线/正文样式不再渗入工具卡与思考块；`wideCodeBlocks` 流式与完成态宽度一致；首次拖拽边缘调宽实时生效且拖拽后设置页预设/滑块可用，宽屏不压住左侧导航栏。
4. **Pi 运行时与性能**：非 Bash 工具 `tool_execution_update` 实时推送 `outputPreview`；部分工具参数正确解析 `url`/`filePath`/`cmd`/`script`/`title`；高频流式 `PiEventProjector.getSnapshot()` 数据精确且避免逐 token 窗口复制；冷启动跳过冗余模型 RPC；工作区扫描命中快速路径。
5. **工程门禁**：`pnpm typecheck`、`pnpm exec oxlint`（0 错误，无新增 React Hooks 告警）、`pnpm architecture:check --changed`（0 新增违规）、`pnpm exec oxfmt --check` 及 Pi 服务回归测试全部通过。
