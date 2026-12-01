# Pi Zero 主题配色引擎（5 种子色自动派生）、内置开源字体与侧边栏视觉精修规格

## 1. 背景与问题

实测对比运行中的 Pi Zero（v0.1.13）与 DeepSeek Harness（`dsh-claude-style` + `dsh-better-sidebar`）后，确认以下核心视觉与交互差距：

1. **Claude 主题被强调色“染脏”**：原 `styleEngine.ts` 将 `--color-selected` 设为 `color-mix(brand 14%, transparent)`、`--color-input-border-focused` 设为 `brand`、`markdownCodeText` 设为 `#8f3c22`，导致侧栏选中任务发粉发脏、输入框整圈棕色硬框、行内代码全染棕红；而 `dsh-claude-style` 坚持**中性暖灰选中态/悬停态/输入框描边**，陶土橙 `#d97757` 仅克制点缀于发送按钮与关键高亮，行内代码保持深墨色 `#161616`，超链接采用克制深蓝 `#184f95`。
2. **缺少内置高品质字体，切换主题不联动字体**：`dsh-claude-style` 随包内置 OFL 1.1 开源可变字体（`InterVariable`、`NotoSerifVariable`、`JetBrainsMonoVariable`），开箱即呈现清晰字重层级；Pi Zero 切 Claude 主题时默认仍落回 Linux 系统无衬线字体，缺少编辑/出版级质感。
3. **15 色散装调色体验差，缺少对比度护栏与多方案管理**：用户手调 15 个互相独立的色值容易翻车且无法保存多套方案；对比之下，DSH 的「5 种子色自动派生 + 描边风格（高光/平色）+ WCAG 对比度实时提示 + 方案新建/复制/重命名/删除」易用且高审美。
4. **顶部预览卡过大、侧边栏与右侧工作台细节偏硬**：
   - 外观页顶部的大对话预览卡占了近半屏，缺少紧凑呼吸感；
   - 左侧任务侧边栏缺少 `宽松 / 紧凑` 密度调节与干净中性圆角选态；
   - 右侧边栏（`[data-workspace-side-frame]`）及代码块、引用块、输入框、滚动条缺少统一精致表面与微投影层次。

## 2. 架构与产品设计

### 2.1 状态所有者与数据结构（保持单写路径 + 向下兼容）

全部个性化外观状态仍由 `packages/ui/src/custom-appearance/store.ts`（`useCustomAppearanceStore`，localStorage key `zcode-custom-appearance-v1`）唯一拥有；宿主主题模式（`system | zai-light | zai-dark`）、界面字号与代码高亮主题继续由宿主 `useAppStore` 唯一拥有。

- **5 种子色结构（`PaletteSeedMode`）**：
  - `accent`（强调色）、`canvas`（画布底色）、`text`（正文文字）、`code`（行内代码字色）、`link`（超链接色），可选 `sidebar`、`bubble` 精细覆写。
  - 方案级属性：`edges: "highlight" | "surface"`（深色高光描边 vs 平色描边）。
- **自定义方案管理（`CustomAppearanceConfig.customSchemes`）**：
  - 最多 12 套用户自定义方案（`id`、`name`、`edges`、`light: PaletteSeedMode`、`dark: PaletteSeedMode`、`recommendedCodeThemes`）。
  - 支持基于任意内置或自定义方案：**新建 / 复制 / 重命名 / 删除 / 还原默认**。
  - 兼容旧版 v1 存储：加载旧配置时无损迁移，不会导致用户现有字号、壁纸、CSS 丢失。
- **内置 6 套精调色卡 + 原生默认**：
  - `claude-code-desktop`（Claude）、`deepseek-crystal`（DeepSeek）、`parchment`（羊皮纸）、`forest-eye-care`（森林）、`dusk`（暮色）、`rose`（蔷薇）、`zcode-native`（Pi Zero 原生）。
- **设计语言解耦**：
  - `designLanguage`（`claude | m3 | fluent | liquid-glass | default`）可在「主题与配色」独立切换，任意配色方案均可自由组合 M3 Expressive / Fluent 2 / Liquid Glass / Claude Desktop 控件语言。
- **字体有序栈 + 内置 OFL 字体**：
  - 在 `packages/ui/src/custom-appearance/fonts/` 内置 OFL 1.1 字体：`InterVariable.woff2`、`NotoSerifVariable.woff2`、`JetBrainsMonoVariable.woff2`、`JetBrainsMonoItalicVariable.woff2` 及 `OFL.txt`。
  - 新增 `typefacePreset`（`claude | sarasa | editorial-serif | system`）与三角色有序优先级栈（`fonts.stacks.{ui,chat,mono}: string[]`，兼容保留旧 `westernFamily / cjkFamily` 字段）。
  - 首次切换至 `claude-code-desktop` 且用户尚未手动改过字体栈时，自动激活内置 `claude` 字体栈（`PiZero Inter` / `PiZero Noto Serif` / `PiZero JetBrains Mono` + 中文字体兜底），开箱即见 Claude 排版质感。
- **侧栏密度配置**：
  - `layout.sidebarDensity: "relaxed" | "compact"`（默认 `"relaxed"`）。

### 2.2 派生色彩引擎与对比度质检（`colorEngine.ts`）

- **纯函数模块**：输入 `PaletteSeedMode` + `mode ("light" | "dark")` + `edges`，确定性派生全部 30+ 语义 CSS 变量：
  - `--color-selected` 恒为纯净中性灰（浅色 `color-mix(in srgb, ${text} 6.5%, transparent)`、深色 `color-mix(in srgb, ${text} 9%, transparent)`），严禁混入 `accent`。
  - `--color-input-border-focused` 恒为温和中性高对比描边（浅色 `22%`、深色 `26%`）+ 柔和投影，不给整个输入框画硬彩框。
  - `--color-brand` / `--color-primary` 专用于主按钮（发送按钮）、开关激活态与关键高亮。
  - `edges === "highlight"` 在深色模式下为卡片与输入框提供细腻顶部 1px 微光内描边；`edges === "surface"` 提供干净平色描边。
- **WCAG 2.1 对比度计算**：实时计算 `text / canvas`、`code / codeBg`、`link / canvas`、`accentFg / accent` 对比度，低于阈值（正文 4.5:1、强调/链接 3.0:1）时在编辑器中展示明确提示。

### 2.3 侧边栏、右侧工作台与元素级精修（`styleEngine.ts`）

- **左侧栏（`[data-project-sidebar-panel]`）**：
  - 干净柔和侧栏底色 + 1px 极淡分割线；
  - `relaxed` 模式下任务项带 `8px` 圆角、舒适行距与无粉脏中性选中胶囊；`compact` 模式下收紧间距容纳更多任务。
- **右侧工作台（`[data-workspace-side-frame]`）**：
  - 参考 `dsh-better-sidebar` 卡片表面语言：清晰圆角卡片、极淡边框、轻盈悬浮交互态，同时保证终端与编辑器表面在开启壁纸时不透字失真。
- **对话元素精修**：
  - 代码块（`[data-streamdown="code-block"]`）：圆角卡片框 + 极淡顶栏底色区分 + 清晰等宽字族；
  - 引用块（`blockquote`）：暖灰半透底 + 2.5px 左竖线 + 圆角；
  - 输入框（`.chat-composer-input-surface`）：柔和实体浮影，聚焦时温和抬升而非刺眼彩框；
  - 滚动条：6px 细圆角半透滚动条。

### 2.4 外观设置页瘦身提质

- **顶部预览卡**（`LiveAppearancePreviewCard.tsx`）：精简为 DSH 风格的一体化紧凑样板条（标题 + 正文 + 行内代码 + 链接 + 发送按钮 + 字号摘要），释放整页空间。
- **Tab 1（主题与配色）**：
  - 6+1 套紧凑色卡网格（5 色点预览 + 使用中状态 + 自定义方案管理操作）+ 新建/复制方案按钮；
  - 独立一行「控件设计语言」分段选择器；
  - 默认收起的「5 种子色编辑与对比度质检」卡片（切换浅/深色自动联动预览、支持重命名/恢复默认/删除自定义方案）+ 背景壁纸与毛玻璃。
- **Tab 2（字体与字号）**：
  - 统一「字号与行距」卡片；
  - 一键字体风格卡（Claude 经典 / 更纱清晰 / 书卷衬线 / 系统默认）带激活态；
  - 按角色（界面 UI / 聊天正文 / 等宽代码）管理**有序字体优先级栈**（上移/下移/移除/搜索添加，区分「推荐」与「本机字体」两组，延续 Linux `fc-list` 兜底）。
- **Tab 3（阅读、侧栏与代码）**：
  - 左侧栏密度（宽松 / 紧凑）+ 对话阅读宽度 + 卡片紧凑度 + 代码高亮主题/行号/折行。
- **Tab 4（高级 CSS）**：保持独立收纳与安全模式恢复。

## 3. 验收标准

1. **视觉与配色质检**：
   - Claude 主题浅色下：左侧选中任务为纯净中性浅灰（无灰粉/棕红脏色）；输入框无棕色硬边；行内代码为深墨色 `#161616`；超链接为 `#184f95`；发送按钮与关键高亮为 `#d97757`。
   - 内置 OFL 字体随包加载成功，选 Claude 主题开箱即呈现清晰中英文与等宽代码层级。
2. **外观设置交互**：
   - 5 种子色自动派生整套 UI 变量，实时显示 WCAG 对比度并标注过低告警；
   - 支持新建、复制、重命名、删除自定义配色方案并持久化；
   - 支持自由组合配色方案与设计语言（Claude / M3 / Fluent 2 / Liquid Glass / 默认）；
   - 字体栈支持搜索、添加、置顶上移、下移、移除与一键恢复；
   - 支持侧栏「宽松 / 紧凑」切换，顶部预览条保持紧凑克制。
3. **工程门禁**：
   - `pnpm typecheck`、`pnpm lint`（0 错误，无新增 React Hooks 告警）、`pnpm architecture:check --changed`（0 违规）、`pnpm test:architecture`、全部 Pi 服务测试、`pnpm run build:bootstrap` 均通过；
   - 打包升级至 `v0.1.14` 并触发 Windows + Linux 双端自动发版。
