import { buildBundledFontFacesCss } from "./bundledFonts.js";
import { resolveContrastForeground } from "./colorEngine.js";
import { buildDualScriptFontCss } from "./fontLoader.js";
import type { ChatStrongWeight, CustomAppearanceConfig, CustomBaseMode } from "./types.js";

/** 根据正文字重与用户粗体偏好计算实际粗体字重（auto 默认 400->600 半粗、500->700，兼顾高分屏对比度与克制感）。 */
export function resolveChatStrongWeight(
  baseWeight: number,
  strongWeight: ChatStrongWeight,
): number {
  if (strongWeight === 600) return Math.max(600, baseWeight);
  if (strongWeight === 700) return Math.max(700, baseWeight);
  if (baseWeight <= 400) return 600;
  if (baseWeight <= 500) return 700;
  return Math.min(800, baseWeight + 100);
}

const VARS_STYLE_ID = "zcode-custom-appearance-vars";
const USER_CSS_STYLE_ID = "zcode-custom-css";
const WALLPAPER_LAYER_ID = "zcode-custom-wallpaper-layer";

const DEFAULT_SANS_FALLBACK =
  '"Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei UI", system-ui, -apple-system, "Segoe UI", sans-serif';
const DEFAULT_MONO_FALLBACK =
  '"JetBrains Mono", "Cascadia Mono", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Noto Sans CJK SC", "Microsoft YaHei UI", monospace';

function hexToSurfaceColor(hexOrCss: string, opacity: number): string {
  const pct = Math.round(Math.min(1, Math.max(0.2, opacity)) * 100);
  if (pct >= 99) return hexOrCss;
  return `color-mix(in srgb, ${hexOrCss} ${pct}%, transparent)`;
}

function quoteCssFontName(name: string): string {
  const trimmed = name.trim().replace(/^["']|["']$/g, "");
  if (!trimmed) return "";
  if (
    /^(sans-serif|serif|monospace|system-ui|ui-sans-serif|ui-serif|ui-monospace)$/i.test(trimmed)
  ) {
    return trimmed;
  }
  return `"${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function buildOrderedStackCss(stack: readonly string[], fallback: string): string {
  const quoted = stack.map(quoteCssFontName).filter(Boolean);
  return quoted.length > 0 ? `${quoted.join(", ")}, ${fallback}` : fallback;
}

function buildAppearanceCss(config: CustomAppearanceConfig, resolvedMode: CustomBaseMode): string {
  const blocks: string[] = [];
  const isDark = resolvedMode === "dark";
  const palette = isDark ? config.darkColors : config.lightColors;
  const wallpaperActive = config.wallpaper.enabled && config.wallpaper.imageUrl.trim().length > 0;
  const surfaceAlpha = wallpaperActive ? config.wallpaper.surfaceOpacity : 1;
  const highlightEdge = config.paletteEdges === "highlight";

  if (config.enableCustomColors || wallpaperActive) {
    const bgColor = config.enableCustomColors ? palette.background : isDark ? "#17181c" : "#f8f8f8";
    const sidebarColor = config.enableCustomColors
      ? palette.sidebar
      : isDark
        ? "#111215"
        : "#f0f0f0";
    const cardColor = config.enableCustomColors ? palette.card : isDark ? "#202227" : "#ffffff";
    const inputColor = config.enableCustomColors ? palette.input : isDark ? "#23252b" : "#ffffff";
    const userBubbleColor = config.enableCustomColors
      ? palette.userBubble
      : isDark
        ? "#2a2d35"
        : "#ececee";

    const colorVars: string[] = [
      `--color-background: ${hexToSurfaceColor(bgColor, wallpaperActive ? Math.max(0.35, surfaceAlpha - 0.15) : 1)};`,
      `--color-panel: ${hexToSurfaceColor(cardColor, surfaceAlpha)};`,
      `--color-header: ${hexToSurfaceColor(bgColor, surfaceAlpha)};`,
      `--color-sidebar: ${hexToSurfaceColor(sidebarColor, wallpaperActive ? Math.max(0.4, surfaceAlpha - 0.1) : 1)};`,
      `--color-card: ${hexToSurfaceColor(cardColor, surfaceAlpha)};`,
      `--color-popover: ${cardColor};`,
      `--color-input: ${hexToSurfaceColor(inputColor, Math.min(1, surfaceAlpha + 0.06))};`,
      `--color-input-focused: ${inputColor};`,
      `--color-user-message-bubble: ${hexToSurfaceColor(userBubbleColor, Math.min(1, surfaceAlpha + 0.05))};`,
      // 终端与编辑器表面保持高不透明度（参考 dsh-better-sidebar issue #90），避免开壁纸后文字透花
      `--color-terminal-bg: ${hexToSurfaceColor(bgColor, Math.max(0.92, surfaceAlpha))};`,
    ];

    if (config.enableCustomColors) {
      const primaryFg = resolveContrastForeground(palette.brand);
      const borderAlpha = isDark ? (highlightEdge ? "12%" : "10%") : "9%";
      const borderHoverAlpha = isDark ? (highlightEdge ? "22%" : "18%") : "18%";
      const selectedAlpha = isDark ? "9%" : "6.5%";
      const hoverAlpha = isDark ? "6.5%" : "4.2%";
      const inputFocusBorderAlpha = isDark ? "26%" : "22%";

      colorVars.push(
        `--color-brand: ${palette.brand};`,
        `--color-primary: ${palette.brand};`,
        `--color-primary-foreground: ${primaryFg};`,
        `--color-resize-handle: color-mix(in srgb, ${palette.brand} 72%, transparent);`,
        `--color-foreground: ${palette.foreground};`,
        `--color-foreground-subtle: ${palette.foregroundSubtle};`,
        `--color-foreground-subtlest: color-mix(in srgb, ${palette.foreground} 42%, transparent);`,
        `--color-border: color-mix(in srgb, ${palette.foreground} ${borderAlpha}, transparent);`,
        `--color-border-hover: color-mix(in srgb, ${palette.foreground} ${borderHoverAlpha}, transparent);`,
        `--color-card-border: color-mix(in srgb, ${palette.foreground} ${borderAlpha}, transparent);`,
        `--color-card-selected: color-mix(in srgb, ${palette.foreground} 6%, ${cardColor});`,
        `--color-surface: color-mix(in srgb, ${palette.foreground} ${isDark ? "4.5%" : "3%"}, transparent);`,
        `--color-surface-hover: color-mix(in srgb, ${palette.foreground} ${hoverAlpha}, transparent);`,
        `--color-hover: color-mix(in srgb, ${palette.foreground} ${hoverAlpha}, transparent);`,
        `--color-secondary: color-mix(in srgb, ${palette.foreground} 7%, ${cardColor});`,
        `--color-tag: color-mix(in srgb, ${palette.foreground} 6.5%, ${cardColor});`,
        `--color-tab: ${sidebarColor};`,
        `--color-tab-active: ${cardColor};`,
        `--color-menu: ${cardColor};`,
        `--color-menu-hover: color-mix(in srgb, ${palette.foreground} ${hoverAlpha}, transparent);`,
        `--color-toast: ${cardColor};`,
        `--color-tooltip: ${cardColor};`,
        `--color-tooltip-foreground: ${palette.foreground};`,
        `--color-popover-foreground: ${palette.foreground};`,
        `--color-popover-header: ${sidebarColor};`,
        `--color-popover-border: color-mix(in srgb, ${palette.foreground} ${borderAlpha}, transparent);`,
        `--color-input-border: color-mix(in srgb, ${palette.foreground} ${isDark ? "13%" : "11%"}, transparent);`,
        `--color-input-border-hover: color-mix(in srgb, ${palette.foreground} ${borderHoverAlpha}, transparent);`,
        // 修复：聚焦边框保持干净中性灰，不再用陶土橙/强调色把整个输入框描成硬棕框
        `--color-input-border-focused: color-mix(in srgb, ${palette.foreground} ${inputFocusBorderAlpha}, transparent);`,
        // 修复：侧栏选中任务态保持纯净中性灰，彻底消除脏粉/偏红底色
        `--color-selected: color-mix(in srgb, ${palette.foreground} ${selectedAlpha}, transparent);`,
        `--color-accent: color-mix(in srgb, ${palette.brand} 11%, transparent);`,
        `--color-markdown-heading: ${palette.markdownHeading};`,
        `--color-markdown-strong: ${palette.markdownStrong};`,
        `--color-markdown-link: ${palette.markdownLink};`,
        `--color-markdown-inline-code-fg: ${palette.markdownCodeText};`,
        `--color-markdown-inline-code-bg: ${palette.markdownCodeBg};`,
        `--color-markdown-quote: ${palette.markdownQuote};`,
      );
    }

    blocks.push(
      `:root:root, :root.theme-zai-light, :root.theme-zai-dark {\n  ${colorVars.join("\n  ")}\n}`,
    );

    if (config.enableCustomColors) {
      blocks.push(
        `/* Markdown 阅读层次与代码块精致表面 */
[data-conversation-selectable="true"] :is(h1, h2, h3, h4, h5, h6) {
  color: var(--color-markdown-heading);
  letter-spacing: -0.012em;
}
[data-conversation-selectable="true"] :is(strong, b) {
  color: var(--color-markdown-strong);
}
[data-conversation-selectable="true"] a {
  color: var(--color-markdown-link);
  text-underline-offset: 3px;
}
[data-conversation-selectable="true"] :not(pre) > code {
  color: var(--color-markdown-inline-code-fg);
  background-color: var(--color-markdown-inline-code-bg);
  border-radius: 5px;
  padding: 0.1em 0.38em;
}
[data-conversation-selectable="true"] blockquote {
  color: var(--color-markdown-quote);
  border-left: 2.5px solid color-mix(in srgb, var(--color-foreground) 22%, transparent);
  background-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "4.5%" : "3.5%"}, transparent);
  border-radius: 0 8px 8px 0;
  padding: 0.45rem 0.85rem;
}
[data-conversation-selectable="true"] :is(ul, ol) > li::marker {
  color: color-mix(in srgb, var(--color-foreground) 42%, transparent);
}
[data-conversation-selectable="true"] th {
  color: var(--color-markdown-heading);
  background-color: color-mix(in srgb, var(--color-foreground) 3.5%, transparent);
}
[data-streamdown="code-block"],
[data-conversation-selectable="true"] pre {
  border-radius: 10px;
  border-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "11%" : "9%"}, transparent);
}
[data-streamdown="code-block"] > div:first-child {
  background-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "4%" : "2.5%"}, transparent);
}
/* 极简细腻滚动条 */
::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
::-webkit-scrollbar-thumb {
  background-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "18%" : "14%"}, transparent);
  border-radius: 9999px;
}
::-webkit-scrollbar-thumb:hover {
  background-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "30%" : "26%"}, transparent);
}`,
      );
    }
  }

  // 左侧任务栏与右侧工作台（参考 dsh-claude-style + dsh-better-sidebar 表面层次与呼吸感）
  const sidebarRelaxed = config.layout.sidebarDensity !== "compact";
  blocks.push(
    `[data-project-sidebar-panel] {
  border-right-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "9%" : "7%"}, transparent);
}
[data-project-sidebar-panel] [class*="group/task-item"] {
  border-radius: ${sidebarRelaxed ? "9px" : "6px"};
  ${sidebarRelaxed ? "padding-block: 6px;" : "padding-block: 3px;"}
  margin-block: ${sidebarRelaxed ? "1px" : "0px"};
}
[data-workspace-side-frame] {
  border-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "10%" : "8%"}, transparent);
  box-shadow: ${
    isDark
      ? highlightEdge
        ? "inset 0 1px 0 rgb(255 255 255 / 6%), 0 6px 20px rgb(0 0 0 / 24%)"
        : "0 4px 16px rgb(0 0 0 / 20%)"
      : "0 2px 12px rgb(20 20 19 / 4%)"
  };
}
[data-workspace-side-frame] [role="tablist"] {
  background-color: color-mix(in srgb, var(--color-foreground) ${isDark ? "2.5%" : "1.8%"}, var(--color-panel));
}
[data-workspace-side-frame] [role="tab"] {
  border-radius: 8px;
}`,
  );

  // 控件设计语言与深色描边质感（与配色方案解耦，可任意自由组合）
  const darkHighlightShadow =
    isDark && highlightEdge ? "inset 0 1px 0 rgb(255 255 255 / 7%), " : "";
  if (config.designLanguage === "claude") {
    blocks.push(
      `[data-zcode-design-language="claude"] .chat-composer-input-surface {
  border-radius: 18px;
  border: 1px solid var(--color-input-border);
  box-shadow: ${darkHighlightShadow}${
    isDark
      ? "0 4px 18px rgb(0 0 0 / 28%), 0 1px 3px rgb(0 0 0 / 16%)"
      : "0 2px 12px rgb(20 20 19 / 5%), 0 1px 2px rgb(20 20 19 / 3%)"
  };
  transition: border-color 150ms ease, box-shadow 150ms ease;
}
[data-zcode-design-language="claude"] .chat-composer-input-surface:focus-within {
  border-color: var(--color-input-border-focused);
  box-shadow: ${darkHighlightShadow}${
    isDark
      ? "0 6px 24px rgb(0 0 0 / 38%), 0 1px 4px rgb(0 0 0 / 22%)"
      : "0 4px 18px rgb(20 20 19 / 8%), 0 1px 3px rgb(20 20 19 / 4%)"
  };
}
[data-zcode-design-language="claude"] [data-v4-user-input-bubble="true"] {
  border-radius: 14px;
  border-color: transparent;
}
[data-zcode-design-language="claude"] [data-streamdown="code-block"] {
  border-radius: 12px;
}`,
    );
  } else if (config.designLanguage === "m3") {
    blocks.push(
      `[data-zcode-design-language="m3"] .chat-composer-input-surface {
  border-radius: 24px;
  border: 1px solid var(--color-input-border);
  box-shadow: ${darkHighlightShadow}0 2px 12px color-mix(in srgb, var(--color-foreground) 6%, transparent);
}
[data-zcode-design-language="m3"] [data-v4-user-input-bubble="true"] {
  border-radius: 20px;
  border-color: transparent;
}
[data-zcode-design-language="m3"] [data-streamdown="code-block"] {
  border-radius: 16px;
}`,
    );
  } else if (config.designLanguage === "fluent") {
    blocks.push(
      `[data-zcode-design-language="fluent"] .chat-composer-input-surface {
  border-radius: 10px;
  border: 1px solid var(--color-input-border);
  box-shadow: ${darkHighlightShadow}0 2px 6px rgb(0 0 0 / 6%);
}
[data-zcode-design-language="fluent"] .chat-composer-input-surface:focus-within {
  border-bottom: 2px solid var(--color-brand);
}
[data-zcode-design-language="fluent"] [data-v4-user-input-bubble="true"] {
  border-radius: 8px;
}`,
    );
  } else if (config.designLanguage === "liquid-glass") {
    blocks.push(
      `[data-zcode-design-language="liquid-glass"] .chat-composer-input-surface {
  border-radius: 20px;
  backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid color-mix(in srgb, var(--color-foreground) 12%, transparent);
  box-shadow: inset 0 1px 0 ${
    isDark ? "rgb(255 255 255 / 12%)" : "rgb(255 255 255 / 72%)"
  }, 0 8px 24px rgb(0 0 0 / ${isDark ? "26%" : "7%"});
}
[data-zcode-design-language="liquid-glass"] [data-v4-user-input-bubble="true"] {
  border-radius: 18px;
  backdrop-filter: blur(14px) saturate(140%);
  box-shadow: inset 0 1px 0 ${isDark ? "rgb(255 255 255 / 10%)" : "rgb(255 255 255 / 65%)"};
}`,
    );
  }

  // 字体系统：内置 OFL 可变字体 + 有序优先级字体栈（兼容旧中英双槽）
  if (config.fonts.enabled) {
    const fontFaceBlocks: string[] = [buildBundledFontFacesCss()];
    const uiStackList = config.fonts.stacks?.ui ?? [];
    const chatStackList = config.fonts.stacks?.chat ?? [];
    const monoStackList = config.fonts.stacks?.mono ?? [];

    const uiHasLegacy =
      config.fonts.ui.westernFamily.trim() !== "" || config.fonts.ui.cjkFamily.trim() !== "";
    const chatHasLegacy =
      config.fonts.chat.westernFamily.trim() !== "" || config.fonts.chat.cjkFamily.trim() !== "";
    const monoHasLegacy =
      config.fonts.mono.westernFamily.trim() !== "" || config.fonts.mono.cjkFamily.trim() !== "";

    let uiStack = DEFAULT_SANS_FALLBACK;
    if (uiStackList.length > 0) {
      uiStack = buildOrderedStackCss(uiStackList, DEFAULT_SANS_FALLBACK);
    } else if (uiHasLegacy) {
      const uiDual = buildDualScriptFontCss(
        "__pizero_ui_west",
        config.fonts.ui.westernFamily,
        config.fonts.ui.cjkFamily,
        DEFAULT_SANS_FALLBACK,
      );
      if (uiDual.fontFacesCss) fontFaceBlocks.push(uiDual.fontFacesCss);
      uiStack = uiDual.stack;
    }

    if (uiStackList.length > 0 || uiHasLegacy || config.fonts.ui.weight !== 400) {
      blocks.push(
        `:root:root {\n  --font-sans: ${uiStack};\n}\nbody, #root {\n  font-family: ${uiStack};\n  font-weight: ${config.fonts.ui.weight};\n}`,
      );
    }

    if (monoStackList.length > 0 || monoHasLegacy || config.fonts.mono.weight !== 400) {
      let monoStack = DEFAULT_MONO_FALLBACK;
      if (monoStackList.length > 0) {
        monoStack = buildOrderedStackCss(monoStackList, DEFAULT_MONO_FALLBACK);
      } else if (monoHasLegacy) {
        const monoDual = buildDualScriptFontCss(
          "__pizero_mono_west",
          config.fonts.mono.westernFamily,
          config.fonts.mono.cjkFamily,
          DEFAULT_MONO_FALLBACK,
        );
        if (monoDual.fontFacesCss) fontFaceBlocks.push(monoDual.fontFacesCss);
        monoStack = monoDual.stack;
      }
      blocks.push(
        `:root:root {\n  --font-mono: ${monoStack};\n}\ncode, pre, kbd, samp, .font-mono {\n  font-family: ${monoStack};\n  font-weight: ${config.fonts.mono.weight};\n}`,
      );
    }

    let chatStack = "";
    if (chatStackList.length > 0) {
      chatStack = buildOrderedStackCss(chatStackList, uiStack);
    } else if (chatHasLegacy) {
      const chatDual = buildDualScriptFontCss(
        "__pizero_chat_west",
        config.fonts.chat.westernFamily,
        config.fonts.chat.cjkFamily,
        uiStack,
      );
      if (chatDual.fontFacesCss) fontFaceBlocks.push(chatDual.fontFacesCss);
      chatStack = chatDual.stack;
    }

    if (fontFaceBlocks.length > 0) {
      blocks.unshift(fontFaceBlocks.join("\n"));
    }

    const resolvedStrongWeight = resolveChatStrongWeight(
      config.fonts.chat.weight,
      config.fonts.chat.strongWeight,
    );
    const chatProps: string[] = [
      `font-size: ${config.fonts.chat.fontSizePx}px;`,
      `line-height: ${config.fonts.chat.lineHeight};`,
      `font-weight: ${config.fonts.chat.weight};`,
    ];
    if (chatStack) {
      blocks.push(
        `:root:root {\n  --zcode-chat-font: ${chatStack};\n  --zcode-chat-strong-weight: ${resolvedStrongWeight};\n}`,
      );
      chatProps.unshift(`font-family: ${chatStack};`);
    } else {
      blocks.push(`:root:root {\n  --zcode-chat-strong-weight: ${resolvedStrongWeight};\n}`);
    }

    blocks.push(
      `[data-conversation-selectable="true"],\n[data-conversation-selectable="true"] p,\n[data-conversation-selectable="true"] li,\n[data-conversation-selectable="true"] blockquote,\n[data-conversation-selectable="true"] td,\n[data-conversation-selectable="true"] th,\n[data-v4-user-input-bubble="true"],\n[data-testid="v4-composer-input"],\n[data-testid="v4-composer-input"] [contenteditable="true"] {\n  ${chatProps.join("\n  ")}\n}\n[data-conversation-selectable="true"] :is(strong, b, h1, h2, h3, h4, h5, h6) {\n  font-weight: ${resolvedStrongWeight};\n}\n[data-conversation-selectable="true"] :is(code, pre, kbd, samp) {\n  font-family: var(--font-mono);\n}\n[data-conversation-selectable="true"] :not(pre) > code {\n  font-size: 0.92em;\n}`,
    );
  }

  if (config.layout.chatMaxWidthPx !== null) {
    const px = config.layout.chatMaxWidthPx;
    blocks.push(
      `:root:root {\n  --zcode-chat-max-width: ${px}px;\n}\n.chat-composer-region {\n  margin-inline: auto;\n}\n[data-v4-timeline-content-column="true"],\n[data-v4-composer-dock-content="true"]:not([data-centered-empty="true"]),\n[data-zcode-resize-frame="true"] {\n  max-width: min(calc(100% - 2rem), var(--zcode-chat-max-width)) !important;\n  width: 100% !important;\n}\n@container conversation (width >= 1280px) {\n  [data-v4-timeline-content-column="true"][class*="-translate-x-42"],\n  [data-v4-composer-dock-content="true"]:not([data-centered-empty="true"])[class*="-translate-x-42"],\n  [data-zcode-resize-frame="true"][class*="-translate-x-42"] {\n    max-width: min(calc(100% - 24rem), var(--zcode-chat-max-width)) !important;\n  }\n}`,
    );
  }

  if (config.layout.wideCodeBlocks) {
    blocks.push(
      `[data-zcode-wide-code="true"] [data-conversation-selectable="true"] > div > p,\n[data-zcode-wide-code="true"] [data-conversation-selectable="true"] > div > ul,\n[data-zcode-wide-code="true"] [data-conversation-selectable="true"] > div > ol,\n[data-zcode-wide-code="true"] [data-conversation-selectable="true"] > div > blockquote {\n  max-width: 72ch;\n}`,
    );
  }

  if (config.layout.compactProcessCards) {
    blocks.push(
      `[data-zcode-compact-process="true"] [data-v4-turn-unit="true"] [data-slot="collapsible"] {\n  margin-block: 2px;\n}\n[data-zcode-compact-process="true"] [data-v4-turn-unit="true"] [data-slot="collapsible-trigger"] {\n  padding-block: 3px;\n  font-size: calc(var(--ui-font-size, 14px) - 2px);\n  opacity: 0.86;\n}`,
    );
  }

  return blocks.join("\n\n");
}

function ensureStyleElement(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  } else if (document.head.lastElementChild !== el) {
    document.head.appendChild(el);
  }
  return el;
}

function syncWallpaperLayer(config: CustomAppearanceConfig, resolvedMode: CustomBaseMode) {
  const active = config.wallpaper.enabled && config.wallpaper.imageUrl.trim().length > 0;
  let layer = document.getElementById(WALLPAPER_LAYER_ID);

  if (!active) {
    if (layer) layer.remove();
    return;
  }

  if (!layer) {
    layer = document.createElement("div");
    layer.id = WALLPAPER_LAYER_ID;
    layer.setAttribute("aria-hidden", "true");
    layer.style.position = "fixed";
    layer.style.inset = "0";
    layer.style.zIndex = "-1";
    layer.style.pointerEvents = "none";
    layer.style.overflow = "hidden";

    const img = document.createElement("div");
    img.dataset.role = "image";
    img.style.position = "absolute";
    img.style.inset = "-24px";
    img.style.backgroundSize = "cover";
    img.style.backgroundPosition = "center";

    const overlay = document.createElement("div");
    overlay.dataset.role = "overlay";
    overlay.style.position = "absolute";
    overlay.style.inset = "0";

    layer.append(img, overlay);
    document.body.prepend(layer);
  }

  const imgEl = layer.querySelector<HTMLElement>('[data-role="image"]');
  const overlayEl = layer.querySelector<HTMLElement>('[data-role="overlay"]');
  if (imgEl) {
    const safeUrl = config.wallpaper.imageUrl.replace(/"/g, '\\"');
    imgEl.style.backgroundImage = `url("${safeUrl}")`;
    imgEl.style.filter = `blur(${config.wallpaper.blurPx}px)`;
  }
  if (overlayEl) {
    const baseRgb = resolvedMode === "dark" ? "16, 17, 21" : "248, 249, 251";
    overlayEl.style.backgroundColor = `rgba(${baseRgb}, ${config.wallpaper.overlayOpacity})`;
  }
}

export function applyCustomAppearanceToDocument(
  config: CustomAppearanceConfig,
  resolvedMode: CustomBaseMode,
  safeModeActive: boolean,
): void {
  if (typeof document === "undefined") return;

  const root = document.documentElement;
  if (config.layout.wideCodeBlocks) {
    root.setAttribute("data-zcode-wide-code", "true");
  } else {
    root.removeAttribute("data-zcode-wide-code");
  }
  if (config.layout.compactProcessCards) {
    root.setAttribute("data-zcode-compact-process", "true");
  } else {
    root.removeAttribute("data-zcode-compact-process");
  }
  if (config.layout.chatMaxWidthPx !== null) {
    root.setAttribute("data-zcode-custom-width", "true");
  } else {
    root.removeAttribute("data-zcode-custom-width");
  }
  root.setAttribute("data-zcode-design-language", config.designLanguage);
  root.setAttribute("data-zcode-sidebar-density", config.layout.sidebarDensity);
  root.setAttribute("data-zcode-palette-edges", config.paletteEdges);

  syncWallpaperLayer(config, resolvedMode);

  const varsStyle = ensureStyleElement(VARS_STYLE_ID);
  const nextVarsCss = buildAppearanceCss(config, resolvedMode);
  if (varsStyle.textContent !== nextVarsCss) {
    varsStyle.textContent = nextVarsCss;
  }

  const cssStyle = ensureStyleElement(USER_CSS_STYLE_ID);
  const nextUserCss = !safeModeActive && config.customCss.enabled ? config.customCss.code : "";
  if (cssStyle.textContent !== nextUserCss) {
    cssStyle.textContent = nextUserCss;
  }
}
