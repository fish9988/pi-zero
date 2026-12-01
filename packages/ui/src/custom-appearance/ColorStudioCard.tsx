import { useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Image,
  Moon,
  RotateCcw,
  Sun,
} from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { Card, CardContent } from "@/components/ui/card.js";
import { Input } from "@/components/ui/input.js";
import { Switch } from "@/components/ui/switch.js";
import { toast } from "@/components/ui/toast.js";
import {
  AppearanceSectionHeader,
  AppearanceSettingRow,
  AppearanceSlider,
} from "./AppearancePrimitives.js";
import { evaluateSeedContrasts } from "./colorEngine.js";
import { BUILTIN_APPEARANCE_PRESETS, DEFAULT_DARK_SEEDS, DEFAULT_LIGHT_SEEDS } from "./presets.js";
import { useCustomAppearanceStore } from "./store.js";
import type { CustomBaseMode, PaletteEdgeStyle, PaletteSeedMode } from "./types.js";

type EditableSeedKey = "accent" | "canvas" | "text" | "code" | "link";

const SEED_FIELDS: Array<{
  key: EditableSeedKey;
  label: string;
  hint: string;
  contrastKey?: "accent" | "text" | "code" | "link";
}> = [
  { key: "accent", label: "强调色", hint: "发送按钮、开关与关键高亮", contrastKey: "accent" },
  { key: "canvas", label: "画布背景", hint: "自动派生侧栏、卡片、气泡与边框" },
  { key: "text", label: "正文文字", hint: "主要文字、标题与次要灰度", contrastKey: "text" },
  { key: "code", label: "行内代码", hint: "行内代码字色（底色自动派生）", contrastKey: "code" },
  { key: "link", label: "超链接", hint: "聊天正文链接高亮色", contrastKey: "link" },
];

function resolveReferenceSeeds(presetId: string, mode: CustomBaseMode): PaletteSeedMode {
  const fallback = mode === "dark" ? DEFAULT_DARK_SEEDS : DEFAULT_LIGHT_SEEDS;
  const preset = BUILTIN_APPEARANCE_PRESETS.find((item) => item.id === presetId);
  if (!preset) return fallback;
  return mode === "dark" ? preset.darkSeeds : preset.lightSeeds;
}

function normalizeHexInput(value: string): string {
  return /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : "#d97757";
}

export function ColorStudioCard({
  editingMode,
  onEditingModeChange,
  onPreviewModeSwitch,
  referencePresetId,
}: {
  editingMode: CustomBaseMode;
  onEditingModeChange: (mode: CustomBaseMode) => void;
  onPreviewModeSwitch?: (mode: CustomBaseMode) => void;
  referencePresetId: string;
}) {
  const config = useCustomAppearanceStore((state) => state.config);
  const updateConfig = useCustomAppearanceStore((state) => state.updateConfig);
  const setSeedColor = useCustomAppearanceStore((state) => state.setSeedColor);
  const setPaletteEdges = useCustomAppearanceStore((state) => state.setPaletteEdges);
  const renameCustomScheme = useCustomAppearanceStore((state) => state.renameCustomScheme);

  const [paletteExpanded, setPaletteExpanded] = useState(false);
  const wallpaperInputRef = useRef<HTMLInputElement>(null);

  const activeSeeds = editingMode === "dark" ? config.darkSeeds : config.lightSeeds;
  const referenceSeeds = resolveReferenceSeeds(referencePresetId, editingMode);
  const contrasts = evaluateSeedContrasts(activeSeeds, editingMode);
  const activeCustomScheme = config.customSchemes.find((item) => item.id === config.activePresetId);

  const previewSwatches = [
    activeSeeds.accent,
    activeSeeds.canvas,
    activeSeeds.text,
    activeSeeds.code,
    activeSeeds.link,
  ];

  const hasLowContrast =
    !contrasts.text.ok || !contrasts.code.ok || !contrasts.link.ok || !contrasts.accent.ok;

  const handleWallpaperFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      toast("图片太大了，建议选 4MB 以内的壁纸以免卡顿", { variant: "warning" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateConfig((prev) => ({
          ...prev,
          wallpaper: {
            ...prev.wallpaper,
            enabled: true,
            imageUrl: reader.result as string,
          },
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <section className="min-w-0 space-y-3">
      <AppearanceSectionHeader
        title="种子色微调与壁纸"
        description="只需调整 5 个种子色，其余侧栏、选中态、气泡与边框自动按色阶派生并实时校验对比度。"
      />

      <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 shadow-none">
        <CardContent className="space-y-0 px-0">
          {/* Master switch + scheme mode switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-ui-base font-medium text-foreground">5 种子色自动派生</span>
                {config.enableCustomColors ? (
                  <span className="flex items-center gap-1" aria-hidden="true">
                    {previewSwatches.map((hex, idx) => (
                      <span
                        key={idx}
                        className="size-2.5 rounded-full border border-border"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </span>
                ) : null}
                {config.enableCustomColors && hasLowContrast ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-warning-surface px-1.5 py-0.5 text-[11px] font-medium text-warning-surface-foreground">
                    <AlertTriangle className="size-3" />
                    部分对比度偏低
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-ui-sm leading-5 text-foreground-subtle">
                {config.enableCustomColors
                  ? `正在编辑${editingMode === "light" ? "浅色" : "深色"}种子色，点击右侧箭头展开微调`
                  : "关闭时完全沿用 Pi Zero 原生明暗配色"}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {config.enableCustomColors ? (
                <>
                  <div
                    role="group"
                    aria-label="编辑明暗方案"
                    className="inline-flex items-center rounded-lg border border-border bg-surface p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onEditingModeChange("light");
                        onPreviewModeSwitch?.("light");
                        setPaletteExpanded(true);
                      }}
                      className={cn(
                        "inline-flex h-6 items-center gap-1 rounded-md px-2 text-ui-xs font-medium transition-colors",
                        editingMode === "light"
                          ? "bg-card text-foreground shadow-xs"
                          : "text-foreground-subtle hover:text-foreground",
                      )}
                    >
                      <Sun className="size-3" />
                      浅色
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onEditingModeChange("dark");
                        onPreviewModeSwitch?.("dark");
                        setPaletteExpanded(true);
                      }}
                      className={cn(
                        "inline-flex h-6 items-center gap-1 rounded-md px-2 text-ui-xs font-medium transition-colors",
                        editingMode === "dark"
                          ? "bg-card text-foreground shadow-xs"
                          : "text-foreground-subtle hover:text-foreground",
                      )}
                    >
                      <Moon className="size-3" />
                      深色
                    </button>
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={paletteExpanded ? "收起配色微调" : "展开配色微调"}
                    aria-expanded={paletteExpanded}
                    onClick={() => setPaletteExpanded((prev) => !prev)}
                  >
                    {paletteExpanded ? (
                      <ChevronUp className="size-3.5 text-foreground-subtle" />
                    ) : (
                      <ChevronDown className="size-3.5 text-foreground-subtle" />
                    )}
                  </Button>
                </>
              ) : null}

              <Switch
                aria-label="启用自定义颜色"
                checked={config.enableCustomColors}
                onCheckedChange={(checked) => {
                  updateConfig((prev) => ({
                    ...prev,
                    enableCustomColors: checked,
                  }));
                  if (checked) setPaletteExpanded(true);
                }}
              />
            </div>
          </div>

          {/* 5-Seed Color Studio Panel */}
          {config.enableCustomColors && paletteExpanded ? (
            <div className="space-y-4 border-t border-border bg-surface/40 p-4">
              {/* Custom scheme name + Dark edge style */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {activeCustomScheme ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0 text-ui-xs font-medium text-foreground-subtle">
                      方案名称
                    </span>
                    <Input
                      value={activeCustomScheme.name}
                      maxLength={32}
                      aria-label="自定义配色方案名称"
                      onChange={(event) =>
                        renameCustomScheme(activeCustomScheme.id, event.currentTarget.value)
                      }
                      className="h-8 max-w-xs"
                    />
                  </div>
                ) : (
                  <span className="text-ui-xs text-foreground-subtle">
                    微调内置预设会自动切为自定义状态；点击上方「复制」可存为独立方案。
                  </span>
                )}

                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-ui-xs font-medium text-foreground-subtle">深色描边</span>
                  <div
                    role="group"
                    aria-label="深色描边风格"
                    className="inline-flex items-center rounded-lg border border-border bg-surface p-0.5"
                  >
                    {(
                      [
                        { id: "highlight", label: "高光描边" },
                        { id: "surface", label: "平色描边" },
                      ] as Array<{ id: PaletteEdgeStyle; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={config.paletteEdges === opt.id}
                        onClick={() => setPaletteEdges(opt.id)}
                        className={cn(
                          "h-6 rounded-md px-2 text-ui-xs font-medium transition-colors",
                          config.paletteEdges === opt.id
                            ? "bg-card text-foreground shadow-xs"
                            : "text-foreground-subtle hover:text-foreground",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 5 Seed Color Pickers with live WCAG Contrast Ratio */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {SEED_FIELDS.map((field) => {
                  const value = activeSeeds[field.key];
                  const refValue = referenceSeeds[field.key];
                  const isModified = value.toLowerCase() !== refValue.toLowerCase();
                  const contrast = field.contrastKey ? contrasts[field.contrastKey] : null;

                  return (
                    <div
                      key={field.key}
                      className="flex items-center justify-between gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                        <span
                          className="relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border shadow-xs"
                          style={{ backgroundColor: value }}
                        >
                          <input
                            type="color"
                            aria-label={`${field.label}颜色`}
                            value={normalizeHexInput(value)}
                            onChange={(event) =>
                              setSeedColor(editingMode, field.key, event.currentTarget.value)
                            }
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-ui-sm font-medium text-foreground">
                              {field.label}
                            </span>
                            <span className="font-mono text-[11px] uppercase tabular-nums text-foreground-subtlest">
                              {value}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-foreground-subtle">
                            {field.hint}
                          </div>
                        </div>
                      </label>

                      <div className="flex shrink-0 items-center gap-1">
                        {contrast ? (
                          <span
                            title={
                              contrast.ok
                                ? `对比度 ${contrast.ratio.toFixed(1)}:1，满足无障碍清晰度要求`
                                : `对比度 ${contrast.ratio.toFixed(1)}:1，低于推荐阈值 ${contrast.minRatio}:1`
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] tabular-nums",
                              contrast.ok
                                ? "bg-surface text-foreground-subtle"
                                : "bg-warning-surface font-medium text-warning-surface-foreground",
                            )}
                          >
                            {contrast.ok ? (
                              <CheckCircle2 className="size-3 text-emerald-500" />
                            ) : (
                              <AlertTriangle className="size-3" />
                            )}
                            {contrast.ratio.toFixed(1)}:1
                          </span>
                        ) : null}

                        {isModified ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            title={`还原为 ${refValue}`}
                            aria-label={`还原${field.label}`}
                            onClick={() => setSeedColor(editingMode, field.key, refValue)}
                          >
                            <RotateCcw className="size-3 text-foreground-subtle" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Background Wallpaper & Translucent Glass */}
          <AppearanceSettingRow
            label={
              <span className="inline-flex items-center gap-1.5">
                <Image className="size-3.5 text-foreground-subtle" />
                背景壁纸与毛玻璃层
              </span>
            }
            description="将图片铺在窗口底层，工作台面板与侧栏以半透明质感透出背景（终端保持高不透明度）。"
            control={
              <Switch
                aria-label="启用背景壁纸与毛玻璃层"
                checked={config.wallpaper.enabled}
                onCheckedChange={(checked) =>
                  updateConfig((prev) => ({
                    ...prev,
                    wallpaper: { ...prev.wallpaper, enabled: checked },
                  }))
                }
              />
            }
          />

          {config.wallpaper.enabled ? (
            <div className="space-y-4 border-t border-border bg-surface/40 px-4 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={wallpaperInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleWallpaperFile}
                />
                <Input
                  value={
                    config.wallpaper.imageUrl.startsWith("data:")
                      ? "(已选择本地图片)"
                      : config.wallpaper.imageUrl
                  }
                  placeholder="粘贴图片链接，或点击右侧选择本地图片"
                  onChange={(event) => {
                    const nextUrl = event.currentTarget.value;
                    updateConfig((prev) => ({
                      ...prev,
                      wallpaper: { ...prev.wallpaper, imageUrl: nextUrl },
                    }));
                  }}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="default"
                  onClick={() => wallpaperInputRef.current?.click()}
                >
                  选择图片
                </Button>
                {config.wallpaper.imageUrl ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="default"
                    onClick={() =>
                      updateConfig((prev) => ({
                        ...prev,
                        wallpaper: { ...prev.wallpaper, imageUrl: "" },
                      }))
                    }
                  >
                    清除
                  </Button>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <AppearanceSlider
                  label="背景模糊度"
                  valueLabel={`${config.wallpaper.blurPx}px`}
                  min={0}
                  max={40}
                  step={1}
                  value={config.wallpaper.blurPx}
                  onChange={(blurPx) =>
                    updateConfig((prev) => ({
                      ...prev,
                      wallpaper: { ...prev.wallpaper, blurPx },
                    }))
                  }
                />
                <AppearanceSlider
                  label="护眼遮罩浓度"
                  valueLabel={`${Math.round(config.wallpaper.overlayOpacity * 100)}%`}
                  min={0.25}
                  max={0.95}
                  step={0.05}
                  value={config.wallpaper.overlayOpacity}
                  onChange={(overlayOpacity) =>
                    updateConfig((prev) => ({
                      ...prev,
                      wallpaper: { ...prev.wallpaper, overlayOpacity },
                    }))
                  }
                />
                <AppearanceSlider
                  label="面板不透明度"
                  valueLabel={`${Math.round(config.wallpaper.surfaceOpacity * 100)}%`}
                  min={0.5}
                  max={1}
                  step={0.05}
                  value={config.wallpaper.surfaceOpacity}
                  onChange={(surfaceOpacity) =>
                    updateConfig((prev) => ({
                      ...prev,
                      wallpaper: { ...prev.wallpaper, surfaceOpacity },
                    }))
                  }
                />
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
