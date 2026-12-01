import { Check, Copy, Plus, Trash2 } from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { toast } from "@/components/ui/toast.js";
import type { Theme } from "@/useTheme.js";
import { AppearanceSectionHeader } from "./AppearancePrimitives.js";
import { derivePaletteFromSeeds, resolveContrastForeground } from "./colorEngine.js";
import { BUILTIN_APPEARANCE_PRESETS } from "./presets.js";
import { MAX_CUSTOM_SCHEMES, useCustomAppearanceStore } from "./store.js";
import type {
  AppearancePreset,
  CustomBaseMode,
  CustomColorScheme,
  PaletteSeedMode,
  ThemeDesignLanguage,
} from "./types.js";

const DESIGN_LANGUAGE_OPTIONS: Array<{
  id: ThemeDesignLanguage;
  label: string;
  hint: string;
}> = [
  { id: "claude", label: "Claude", hint: "柔和微影与中性聚焦" },
  { id: "m3", label: "Material 3", hint: "圆润药丸与表达力圆角" },
  { id: "fluent", label: "Fluent 2", hint: "干练描边与底线聚焦" },
  { id: "liquid-glass", label: "Liquid Glass", hint: "半透明玻璃微光浮层" },
  { id: "default", label: "原生默认", hint: "基础几何轮廓" },
];

function ColorSchemeCard({
  id,
  name,
  badge,
  seeds,
  resolvedMode,
  active,
  isCustom,
  onSelect,
  onDuplicate,
  onDelete,
}: {
  id: string;
  name: string;
  badge: string;
  seeds: PaletteSeedMode;
  resolvedMode: CustomBaseMode;
  active: boolean;
  isCustom?: boolean;
  onSelect: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  const palette = derivePaletteFromSeeds(seeds, resolvedMode);
  const checkFg = resolveContrastForeground(palette.brand);
  const neutralActivePill =
    resolvedMode === "dark" ? "rgba(255,255,255,0.10)" : "rgba(20,20,19,0.07)";

  return (
    <div
      data-preset-id={id}
      className={cn(
        "group relative flex min-w-0 flex-col rounded-xl border p-2.5 transition-colors",
        active
          ? "border-brand bg-card ring-1 ring-brand/40"
          : "border-border bg-card hover:border-border-hover hover:bg-surface-hover",
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        onClick={onSelect}
        className="flex min-w-0 flex-1 flex-col gap-2 text-left"
      >
        {/* Crisp compact 2-pane swatch preview */}
        <div
          aria-hidden="true"
          className="relative flex h-14 w-full overflow-hidden rounded-lg border"
          style={{ backgroundColor: palette.background, borderColor: palette.border }}
        >
          {/* Mini sidebar */}
          <div
            className="flex h-full w-[30%] shrink-0 flex-col justify-center gap-1 border-r px-1.5"
            style={{ backgroundColor: palette.sidebar, borderColor: palette.border }}
          >
            <div
              className="h-2 w-full rounded-[3px]"
              style={{ backgroundColor: neutralActivePill }}
            />
            <div
              className="h-1.5 w-3/4 rounded-full"
              style={{ backgroundColor: palette.foregroundSubtle, opacity: 0.3 }}
            />
          </div>
          {/* Mini canvas */}
          <div className="flex min-w-0 flex-1 flex-col justify-between p-2">
            <div className="flex items-center justify-between gap-2">
              <span
                className="h-1.5 w-12 rounded-full"
                style={{ backgroundColor: palette.foreground, opacity: 0.72 }}
              />
              <span
                className="h-2.5 w-5 rounded-[4px]"
                style={{ backgroundColor: palette.userBubble }}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <span
                  className="h-1.5 w-6 rounded-[3px]"
                  style={{ backgroundColor: palette.markdownCodeBg }}
                />
                <span
                  className="h-1.5 w-5 rounded-full"
                  style={{ backgroundColor: palette.markdownLink, opacity: 0.85 }}
                />
              </div>
              <span className="h-2.5 w-4 rounded-full" style={{ backgroundColor: palette.brand }} />
            </div>
          </div>

          {active ? (
            <span
              className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full shadow-xs"
              style={{ backgroundColor: palette.brand, color: checkFg }}
            >
              <Check className="size-2.5 stroke-[3]" />
            </span>
          ) : null}
        </div>

        {/* Name + 5 seed dots */}
        <div className="flex items-center justify-between gap-1.5 px-0.5">
          <div className="min-w-0">
            <div className="truncate text-ui-sm font-medium text-foreground">{name}</div>
            <div className="truncate text-[11px] text-foreground-subtlest">{badge}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
            {[seeds.accent, seeds.canvas, seeds.text, seeds.link].map((hex, i) => (
              <span
                key={i}
                className="size-2.5 rounded-full border border-border"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>
      </button>

      {/* Subtle hover actions for duplicate / delete */}
      <div className="mt-1.5 flex items-center justify-end gap-1 border-t border-border/60 pt-1.5">
        {onDuplicate ? (
          <button
            type="button"
            title="复制此方案为自定义方案"
            onClick={onDuplicate}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-foreground-subtle transition-colors hover:bg-hover hover:text-foreground"
          >
            <Copy className="size-3" />
            复制
          </button>
        ) : null}
        {isCustom && onDelete ? (
          <button
            type="button"
            title="删除自定义方案"
            onClick={onDelete}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-foreground-subtle transition-colors hover:bg-destructive-surface hover:text-destructive-surface-foreground"
          >
            <Trash2 className="size-3" />
            删除
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ThemeCustomizeCard({
  resolvedMode,
  onPresetApplied,
  onApplyRecommendedCodeThemes,
}: {
  resolvedMode: CustomBaseMode;
  setTheme?: (theme: Theme) => void;
  onPresetApplied?: (presetId: string) => void;
  onApplyRecommendedCodeThemes?: (themes: {
    light: NonNullable<AppearancePreset["recommendedCodeThemes"]>["light"];
    dark: NonNullable<AppearancePreset["recommendedCodeThemes"]>["dark"];
  }) => void;
}) {
  const activePresetId = useCustomAppearanceStore((state) => state.config.activePresetId);
  const designLanguage = useCustomAppearanceStore((state) => state.config.designLanguage);
  const customSchemes = useCustomAppearanceStore((state) => state.config.customSchemes);
  const applyPreset = useCustomAppearanceStore((state) => state.applyPreset);
  const setDesignLanguage = useCustomAppearanceStore((state) => state.setDesignLanguage);
  const createCustomScheme = useCustomAppearanceStore((state) => state.createCustomScheme);
  const duplicateScheme = useCustomAppearanceStore((state) => state.duplicateScheme);
  const deleteCustomScheme = useCustomAppearanceStore((state) => state.deleteCustomScheme);

  const handleSelectBuiltin = (preset: AppearancePreset) => {
    applyPreset(preset.id);
    if (preset.recommendedCodeThemes && onApplyRecommendedCodeThemes) {
      onApplyRecommendedCodeThemes(preset.recommendedCodeThemes);
    }
    onPresetApplied?.(preset.id);
  };

  const handleSelectCustom = (scheme: CustomColorScheme) => {
    applyPreset(scheme.id);
    onPresetApplied?.(scheme.id);
  };

  const handleNewScheme = () => {
    const created = createCustomScheme();
    if (!created) {
      toast(`最多保存 ${MAX_CUSTOM_SCHEMES} 套自定义方案`, { variant: "warning" });
      return;
    }
    onPresetApplied?.(created);
    toast("已基于当前配色新建自定义方案", { variant: "success" });
  };

  const handleDuplicate = (sourceId: string) => {
    const created = duplicateScheme(sourceId);
    if (!created) {
      toast(`最多保存 ${MAX_CUSTOM_SCHEMES} 套自定义方案`, { variant: "warning" });
      return;
    }
    onPresetApplied?.(created);
    toast("已复制为新的自定义方案", { variant: "success" });
  };

  const activeDesignHint =
    DESIGN_LANGUAGE_OPTIONS.find((item) => item.id === designLanguage)?.hint ?? "";

  return (
    <div className="min-w-0 space-y-6">
      {/* 1. Color cards & custom scheme manager */}
      <section className="min-w-0 space-y-3">
        <AppearanceSectionHeader
          title="颜色卡与方案"
          description="内置 6 套精调色卡，中性选中态与边框自动派生不发脏；可复制或新建多套个人方案。"
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={customSchemes.length >= MAX_CUSTOM_SCHEMES}
              onClick={handleNewScheme}
            >
              <Plus className="size-3.5" />
              新建方案
            </Button>
          }
        />

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {BUILTIN_APPEARANCE_PRESETS.map((preset) => (
            <ColorSchemeCard
              key={preset.id}
              id={preset.id}
              name={preset.name}
              badge={preset.badge}
              seeds={resolvedMode === "dark" ? preset.darkSeeds : preset.lightSeeds}
              resolvedMode={resolvedMode}
              active={activePresetId === preset.id}
              onSelect={() => handleSelectBuiltin(preset)}
              onDuplicate={
                preset.id !== "zcode-native" ? () => handleDuplicate(preset.id) : undefined
              }
            />
          ))}

          {customSchemes.map((scheme) => (
            <ColorSchemeCard
              key={scheme.id}
              id={scheme.id}
              name={scheme.name}
              badge="自定义方案"
              seeds={resolvedMode === "dark" ? scheme.dark : scheme.light}
              resolvedMode={resolvedMode}
              active={activePresetId === scheme.id}
              isCustom
              onSelect={() => handleSelectCustom(scheme)}
              onDuplicate={() => handleDuplicate(scheme.id)}
              onDelete={() => {
                deleteCustomScheme(scheme.id);
                toast(`已删除方案「${scheme.name}」`, { variant: "info" });
              }}
            />
          ))}
        </div>
      </section>

      {/* 2. Independent Design Language Switcher */}
      <section className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-ui-base font-semibold text-foreground">控件设计语言</h3>
            <p className="mt-0.5 text-ui-xs text-foreground-subtle">
              与颜色卡完全解耦，可任意组合圆角、浮层阴影与聚焦风格 · {activeDesignHint}
            </p>
          </div>
        </div>
        <div
          role="radiogroup"
          aria-label="控件设计语言"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1"
        >
          {DESIGN_LANGUAGE_OPTIONS.map((opt) => {
            const active = designLanguage === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setDesignLanguage(opt.id)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-ui-xs font-medium transition-colors",
                  active
                    ? "bg-card text-foreground shadow-xs"
                    : "text-foreground-subtle hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
