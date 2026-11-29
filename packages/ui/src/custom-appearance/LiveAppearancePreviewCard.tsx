import { Sparkles } from "lucide-react";
import { CodeBlock } from "@/components/ai-elements/code-block.js";
import { getCodePreviewTheme } from "@/lib/codePreviewPreferences.js";
import type { CodePreviewSettings } from "@/store/index.js";
import { buildCssFontStack } from "./fontLoader.js";
import { BUILTIN_APPEARANCE_PRESETS } from "./presets.js";
import { useCustomAppearanceStore } from "./store.js";
import { resolveChatStrongWeight } from "./styleEngine.js";
import type { CustomBaseMode } from "./types.js";

const PREVIEW_CODE_SAMPLE = `export function resolveWorkspace(path: string) {
  return { engine: "pi-native", cwd: path, idleTtlMs: 300_000 };
}`;

export function LiveAppearancePreviewCard({
  resolvedMode,
  uiFontSizePx,
  codePreviewSettings,
}: {
  resolvedMode: CustomBaseMode;
  uiFontSizePx: number;
  codePreviewSettings: CodePreviewSettings;
}) {
  const config = useCustomAppearanceStore((state) => state.config);
  const activePreset = BUILTIN_APPEARANCE_PRESETS.find(
    (preset) => preset.id === config.activePresetId,
  );
  const activeCodeTheme = getCodePreviewTheme(resolvedMode, codePreviewSettings);

  const previewUiStack = buildCssFontStack(
    config.fonts.ui.westernFamily,
    config.fonts.ui.cjkFamily,
    "system-ui, sans-serif",
  );
  const previewChatStack = buildCssFontStack(
    config.fonts.chat.westernFamily,
    config.fonts.chat.cjkFamily,
    previewUiStack,
  );
  const previewMonoStack = buildCssFontStack(
    config.fonts.mono.westernFamily,
    config.fonts.mono.cjkFamily,
    '"Cascadia Mono", "JetBrains Mono", ui-monospace, monospace',
  );

  const chatFontSize = config.fonts.enabled ? config.fonts.chat.fontSizePx : uiFontSizePx;
  const chatLineHeight = config.fonts.enabled ? config.fonts.chat.lineHeight : 1.65;
  const chatWeight = config.fonts.enabled ? config.fonts.chat.weight : 400;
  const strongWeight = config.fonts.enabled
    ? resolveChatStrongWeight(config.fonts.chat.weight, config.fonts.chat.strongWeight)
    : 600;

  return (
    <div
      data-testid="appearance-live-preview"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      {/* Preview metadata bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/60 px-3.5 py-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-3.5 text-brand" />
          <span className="text-ui-xs font-medium text-foreground">实时外观预览</span>
          <span className="rounded-md bg-card px-1.5 py-0.5 text-ui-xs text-foreground-subtle">
            {activePreset ? activePreset.name : "自定义配色"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-ui-xs tabular-nums text-foreground-subtlest">
          <span>{resolvedMode === "dark" ? "深色" : "浅色"}</span>
          <span>·</span>
          <span>界面 {uiFontSizePx}px</span>
          <span>·</span>
          <span>正文 {chatFontSize}px</span>
          <span>·</span>
          <span>代码 {codePreviewSettings.fontSizePx}px</span>
        </div>
      </div>

      {/* Live conversation + markdown + code canvas */}
      <div className="space-y-3 bg-background p-4">
        {/* User message bubble */}
        <div className="flex justify-end">
          <div
            data-v4-user-input-bubble="true"
            className="max-w-[85%] rounded-xl border border-border bg-user-message-bubble px-3 py-1.5 text-foreground"
            style={{
              fontFamily: config.fonts.enabled
                ? `var(--zcode-chat-font, ${previewChatStack})`
                : undefined,
              fontSize: `${chatFontSize}px`,
              lineHeight: chatLineHeight,
              fontWeight: chatWeight,
            }}
          >
            帮我看看当前工作台的字体、配色和代码块效果。
          </div>
        </div>

        {/* Assistant markdown + syntax highlighted code */}
        <div
          data-conversation-selectable="true"
          className="space-y-2 text-foreground"
          style={{
            fontFamily: config.fonts.enabled
              ? `var(--zcode-chat-font, ${previewChatStack})`
              : undefined,
            fontSize: `${chatFontSize}px`,
            lineHeight: chatLineHeight,
            fontWeight: chatWeight,
          }}
        >
          <p className="m-0">
            已按当前外观实时渲染：
            <strong style={{ fontWeight: strongWeight }}>中英文混排粗体</strong>、
            <code
              className="mx-1 rounded-[4px] bg-[var(--color-markdown-inline-code-bg,color-mix(in_srgb,var(--color-foreground)_8%,transparent))] px-[0.35em] py-[0.06em] text-[0.92em] text-[var(--color-markdown-inline-code-fg,var(--color-foreground))]"
              style={{
                fontFamily: config.fonts.enabled
                  ? `var(--font-mono, ${previewMonoStack})`
                  : undefined,
                fontWeight: config.fonts.enabled ? config.fonts.mono.weight : 400,
              }}
            >
              pi-zero
            </code>
            行内代码与下方语法高亮代码块。
          </p>

          <blockquote className="m-0 border-l-2 border-border pl-3 text-foreground-subtle">
            切换主题、字号、代码高亮或壁纸时，此处会同步生效，无需离开设置页。
          </blockquote>

          <div className="pt-0.5">
            <CodeBlock
              code={PREVIEW_CODE_SAMPLE}
              language="typescript"
              theme={activeCodeTheme}
              showLineNumbers={codePreviewSettings.showLineNumbers}
              wrapLongLines={codePreviewSettings.wrapLongLines}
              fontSizePx={codePreviewSettings.fontSizePx}
              className="overflow-hidden rounded-lg border border-border"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
