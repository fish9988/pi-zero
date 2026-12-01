import { ArrowUp, Sparkles } from "lucide-react";
import { resolveContrastForeground } from "./colorEngine.js";
import { BUILTIN_APPEARANCE_PRESETS } from "./presets.js";
import { useCustomAppearanceStore } from "./store.js";
import { resolveChatStrongWeight } from "./styleEngine.js";
import type { CustomBaseMode } from "./types.js";
import type { CodePreviewSettings } from "@/store/index.js";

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
  const activeBuiltin = BUILTIN_APPEARANCE_PRESETS.find(
    (preset) => preset.id === config.activePresetId,
  );
  const activeCustom = config.customSchemes.find((scheme) => scheme.id === config.activePresetId);
  const schemeLabel = activeCustom?.name ?? activeBuiltin?.name ?? "自定义配色";

  const palette = resolvedMode === "dark" ? config.darkColors : config.lightColors;
  const accentFg = resolveContrastForeground(palette.brand);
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
      {/* Compact metadata strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/60 px-3.5 py-1.5">
        <div className="flex items-center gap-2">
          <Sparkles className="size-3.5 text-brand" />
          <span className="text-ui-xs font-medium text-foreground">实时样板</span>
          <span className="rounded-md bg-card px-1.5 py-0.5 text-ui-xs text-foreground-subtle">
            {schemeLabel}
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

      {/* Concise DSH-style sample bar: sidebar swatch + prose/code/link + accent send button */}
      <div className="flex min-w-0 items-stretch bg-background">
        {/* Mini sidebar preview strip */}
        <div
          aria-hidden="true"
          className="hidden w-32 shrink-0 flex-col justify-between border-r border-border bg-sidebar p-2.5 sm:flex"
        >
          <div className="space-y-1">
            <div className="truncate rounded-md bg-selected px-2 py-1 text-ui-xs font-medium text-foreground">
              当前会话
            </div>
            <div className="truncate rounded-md px-2 py-1 text-ui-xs text-foreground-subtle">
              历史任务
            </div>
          </div>
          <div className="flex items-center gap-1.5 px-1 text-[11px] text-foreground-subtlest">
            <span className="size-2 rounded-full bg-brand" />
            <span>Pi Zero</span>
          </div>
        </div>

        {/* Main prose + inline code + link + send button */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div
            data-conversation-selectable="true"
            data-conversation-markdown="true"
            className="min-w-0 flex-1 space-y-1 text-foreground"
            style={{
              fontFamily: config.fonts.enabled
                ? "var(--zcode-chat-font, var(--font-sans))"
                : undefined,
              fontSize: `${chatFontSize}px`,
              lineHeight: chatLineHeight,
              fontWeight: chatWeight,
            }}
          >
            <div className="truncate font-semibold" style={{ fontWeight: strongWeight }}>
              今天想做点什么？
            </div>
            <p className="m-0 text-ui-sm leading-6 text-foreground">
              先运行{" "}
              <code
                className="rounded-[5px] bg-[var(--color-markdown-inline-code-bg,color-mix(in_srgb,var(--color-foreground)_6%,transparent))] px-[0.38em] py-[0.08em] font-mono text-[0.9em] text-[var(--color-markdown-inline-code-fg,var(--color-foreground))]"
                style={{ fontWeight: config.fonts.enabled ? config.fonts.mono.weight : 400 }}
              >
                pi-zero --check
              </code>{" "}
              再看看{" "}
              <span
                className="underline underline-offset-3"
                style={{ color: "var(--color-markdown-link, var(--color-brand))" }}
              >
                变更记录
              </span>
            </p>
          </div>

          <span
            aria-hidden="true"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-ui-xs font-medium shadow-xs"
            style={{ backgroundColor: palette.brand, color: accentFg }}
          >
            <span>发送</span>
            <ArrowUp className="size-3.5" />
          </span>
        </div>
      </div>
    </div>
  );
}
