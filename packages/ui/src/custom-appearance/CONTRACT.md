# custom-appearance 模块契约

负责个人化外观定制与运行时样式注入，集中隔离以降低与上游同步时的代码冲突：

- `CustomAppearanceRuntime`：在 `Root` 挂载，同步主题配色变量、三端字体、壁纸层、聊天栏宽度与自定义 CSS，并提供 `Ctrl/Cmd+Shift+Alt+R` 安全模式快捷键。
- `CustomAppearanceSettings`：挂载于「设置 → 外观」，提供统一的顶部 3 档明暗模式栏（跟随系统 / 浅色 / 深色）、导入/导出/全局还原、实时对话与代码块综合预览，以及 4 个分组 Tab（主题与配色、字体与字号、阅读与代码、高级 CSS）。
- `ChatWidthResizeHandle`：挂载于 `ConversationTimeline`，提供半高防误触隐藏拖拽边界（150ms 悬停显形、对称调宽、双击还原）。
