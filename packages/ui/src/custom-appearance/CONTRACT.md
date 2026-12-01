# custom-appearance 模块契约

负责个人化外观定制与运行时样式注入，集中隔离以降低与上游同步时的代码冲突：

- `CustomAppearanceRuntime`：在 `Root` 挂载，注入内置 OFL 1.1 可变字体（Inter / Noto Serif / JetBrains Mono）、5 种子色自动派生的语义色彩变量、控件设计语言（Claude / M3 / Fluent 2 / Liquid Glass）、侧栏与右侧工作台表面精修、有序字体栈、壁纸层、聊天栏宽度与自定义 CSS，并提供 `Ctrl/Cmd+Shift+Alt+R` 安全模式快捷键。
- `CustomAppearanceSettings`：挂载于「设置 → 外观」，提供顶部 3 档明暗模式栏、导入/导出/全局还原、紧凑实时样板条，以及 4 个分组 Tab（主题与配色含 6+1 色卡与多自定义方案管理及 5 种子色 WCAG 对比度质检、字体与字号含有序字体优先级栈、侧栏与代码、高级 CSS）。
- `ChatWidthResizeHandle`：挂载于 `ConversationTimeline`，提供半高防误触隐藏拖拽边界（150ms 悬停显形、对称调宽、双击还原）。
