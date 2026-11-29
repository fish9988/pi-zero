import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, RefreshCw, RotateCcw, Search } from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { Card, CardContent } from "@/components/ui/card.js";
import { Input } from "@/components/ui/input.js";
import { Switch } from "@/components/ui/switch.js";
import { usePlatform } from "@/hooks/usePlatform.js";
import { MAX_UI_FONT_SIZE_PX, MIN_UI_FONT_SIZE_PX } from "@/lib/uiFontSize.js";
import type { CodePreviewSettings } from "@/store/index.js";
import {
  AppearanceSectionHeader,
  AppearanceSettingRow,
  AppearanceSlider,
} from "./AppearancePrimitives.js";
import {
  FALLBACK_CJK_FONTS,
  FALLBACK_MONO_FONTS,
  FALLBACK_WESTERN_FONTS,
  querySystemLocalFonts,
  resolveFontCandidate,
  type LocalFontEntry,
  type LocalFontLoadStatus,
} from "./fontLoader.js";
import { BUILTIN_FONT_PAIRING_PRESETS } from "./presets.js";
import { useCustomAppearanceStore } from "./store.js";
import { resolveChatStrongWeight } from "./styleEngine.js";
import type { ChatStrongWeight, FontPairingPreset } from "./types.js";

type FontScope = "ui" | "chat" | "mono";

const FONT_SCOPE_TABS: Array<{ id: FontScope; label: string }> = [
  { id: "ui", label: "界面 UI" },
  { id: "chat", label: "聊天正文" },
  { id: "mono", label: "等宽代码" },
];

const WEIGHT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 300, label: "300 细体" },
  { value: 400, label: "400 常规" },
  { value: 500, label: "500 适中" },
  { value: 600, label: "600 半粗" },
  { value: 700, label: "700 粗体" },
];

const STRONG_WEIGHT_OPTIONS: Array<{ value: ChatStrongWeight; label: string }> = [
  { value: "auto", label: "自动（推荐 600）" },
  { value: 600, label: "600 半粗" },
  { value: 700, label: "700 标准粗体" },
];

function FontFamilyCombobox({
  label,
  value,
  placeholder,
  options,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filterText, setFilterText] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setFilterText("");
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const filteredOptions = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    if (!query) return options.slice(0, 80);
    return options.filter((family) => family.toLowerCase().includes(query)).slice(0, 80);
  }, [filterText, options]);

  return (
    <div ref={containerRef} className="relative min-w-0 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-ui-sm font-medium text-foreground">{label}</span>
        {value ? (
          <button
            type="button"
            onClick={() => {
              onChange("");
              setFilterText("");
            }}
            className="inline-flex items-center gap-1 text-ui-xs text-foreground-subtle transition-colors hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            默认
          </button>
        ) : null}
      </div>

      <div className="relative">
        <Input
          size="default"
          value={open ? filterText : value}
          placeholder={value || placeholder}
          onFocus={() => {
            setFilterText(value);
            setOpen(true);
          }}
          onChange={(event) => {
            const next = event.currentTarget.value;
            setFilterText(next);
            onChange(next);
            if (!open) setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setOpen(false);
              setFilterText("");
              event.currentTarget.blur();
            } else if (event.key === "Enter" && open && filteredOptions.length > 0) {
              event.preventDefault();
              const first = filteredOptions[0];
              if (first) {
                onChange(first);
                setOpen(false);
                setFilterText("");
              }
            }
          }}
          className="pr-8"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={`展开${label}列表`}
          onClick={() => {
            setOpen((prev) => {
              const next = !prev;
              if (next) setFilterText("");
              return next;
            });
          }}
          className="absolute inset-y-0 right-1.5 flex items-center px-1 text-foreground-subtle hover:text-foreground"
        >
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </button>
      </div>

      {open ? (
        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
          <div className="flex items-center gap-1.5 border-b border-border px-2 py-1 text-ui-xs text-foreground-subtlest">
            <Search className="size-3" />
            <span>直接输入过滤或自定义字体名（共 {options.length} 个候选）</span>
          </div>
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange("");
              setOpen(false);
              setFilterText("");
            }}
            className={cn(
              "mt-1 flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-ui-sm transition-colors hover:bg-hover",
              !value ? "bg-selected font-medium text-foreground" : "text-foreground-subtle",
            )}
          >
            <span>跟随系统默认</span>
            {!value ? <Check className="size-3.5 text-brand" /> : null}
          </button>
          {filteredOptions.length === 0 ? (
            <div className="px-2.5 py-2 text-ui-xs text-foreground-subtlest">
              无匹配本机字体，回车或直接离开将保留手动输入的字体名
            </div>
          ) : (
            filteredOptions.map((family) => {
              const active = value.toLowerCase() === family.toLowerCase();
              return (
                <button
                  key={family}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onChange(family);
                    setOpen(false);
                    setFilterText("");
                  }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-ui-sm transition-colors hover:bg-hover",
                    active ? "bg-selected font-medium text-foreground" : "text-foreground",
                  )}
                  style={{ fontFamily: `"${family}", system-ui, sans-serif` }}
                >
                  <span className="truncate">{family}</span>
                  {active ? <Check className="size-3.5 shrink-0 text-brand" /> : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

function WeightSegmentPicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (weight: number) => void;
}) {
  return (
    <div
      role="group"
      aria-label="字重选择"
      className="grid grid-cols-5 gap-1 rounded-lg border border-border bg-surface p-0.5"
    >
      {WEIGHT_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-6 truncate rounded-md px-1.5 text-ui-xs font-medium tabular-nums transition-colors",
              active
                ? "bg-card text-foreground shadow-xs"
                : "text-foreground-subtle hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function FontCustomizeCard({
  uiFontSizePx,
  setUiFontSizePx,
  codePreviewSettings,
  setCodePreviewSettings,
  isMacDesktop,
  fontSmoothingEnabled,
  setFontSmoothingEnabled,
}: {
  uiFontSizePx: number;
  setUiFontSizePx: (fontSizePx: number) => void;
  codePreviewSettings: CodePreviewSettings;
  setCodePreviewSettings: (settings: Partial<CodePreviewSettings>) => void;
  isMacDesktop: boolean;
  fontSmoothingEnabled: boolean;
  setFontSmoothingEnabled: (enabled: boolean) => void;
}) {
  const platform = usePlatform();
  const fonts = useCustomAppearanceStore((state) => state.config.fonts);
  const updateConfig = useCustomAppearanceStore((state) => state.updateConfig);

  const [activeScope, setActiveScope] = useState<FontScope>("ui");
  const [loadStatus, setLoadStatus] = useState<LocalFontLoadStatus>("idle");
  const [localFonts, setLocalFonts] = useState<LocalFontEntry[]>([]);

  const loadLocalFonts = useCallback(async () => {
    setLoadStatus("loading");
    const result = await querySystemLocalFonts(platform.listSystemFonts);
    setLoadStatus(result.status);
    setLocalFonts(result.fonts);
  }, [platform.listSystemFonts]);

  useEffect(() => {
    void loadLocalFonts();
  }, [loadLocalFonts]);

  const westernTextOptions = useMemo(
    () =>
      localFonts.length > 0
        ? [
            ...localFonts.filter((f) => !f.isLikelyCjk).map((f) => f.family),
            ...localFonts.filter((f) => f.isLikelyCjk).map((f) => f.family),
          ]
        : Array.from(new Set([...FALLBACK_WESTERN_FONTS, ...FALLBACK_CJK_FONTS])),
    [localFonts],
  );

  const cjkOptions = useMemo(
    () =>
      localFonts.length > 0
        ? [
            ...localFonts.filter((f) => f.isLikelyCjk).map((f) => f.family),
            ...localFonts.filter((f) => !f.isLikelyCjk).map((f) => f.family),
          ]
        : FALLBACK_CJK_FONTS,
    [localFonts],
  );

  const monoOptions = useMemo(
    () =>
      localFonts.length > 0
        ? [
            ...localFonts.filter((f) => f.isLikelyMono && !f.isLikelyCjk).map((f) => f.family),
            ...localFonts.filter((f) => f.isLikelyMono && f.isLikelyCjk).map((f) => f.family),
            ...localFonts.filter((f) => !f.isLikelyMono).map((f) => f.family),
          ]
        : FALLBACK_MONO_FONTS,
    [localFonts],
  );

  const hasCustomScope = (scope: FontScope): boolean => {
    const target = fonts[scope];
    return Boolean(target.westernFamily || target.cjkFamily || target.weight !== 400);
  };

  const activeConfig = fonts[activeScope];
  const westernOptions = activeScope === "mono" ? monoOptions : westernTextOptions;
  const westernPlaceholder =
    activeScope === "mono"
      ? "如 JetBrains Mono、Cascadia Code"
      : activeScope === "chat"
        ? "如 Georgia、Inter"
        : "如 Inter、Segoe UI";
  const cjkPlaceholder =
    activeScope === "mono"
      ? "如 Sarasa Term SC、Noto Sans CJK SC"
      : activeScope === "chat"
        ? "如 Sarasa UI SC、霞鹜文楷"
        : "如 Sarasa UI SC、Noto Sans CJK SC";

  const updateActiveFont = (
    patch: Partial<{ westernFamily: string; cjkFamily: string; weight: number }>,
  ) => {
    updateConfig((prev) => ({
      ...prev,
      fonts: {
        ...prev.fonts,
        enabled: true,
        activePairingPresetId: "",
        [activeScope]: {
          ...prev.fonts[activeScope],
          ...patch,
        },
      },
    }));
  };

  const resolvedStrongWeight = resolveChatStrongWeight(fonts.chat.weight, fonts.chat.strongWeight);
  const availableFamilyNames = loadStatus === "ready" ? localFonts.map((f) => f.family) : [];

  const applyFontPairingPreset = (preset: FontPairingPreset) => {
    const isSystemReset = preset.id === "system-default";
    updateConfig((prev) => ({
      ...prev,
      fonts: {
        ...prev.fonts,
        enabled: !isSystemReset,
        activePairingPresetId: preset.id,
        ui: {
          westernFamily: resolveFontCandidate(preset.ui.westernCandidates, availableFamilyNames),
          cjkFamily: resolveFontCandidate(preset.ui.cjkCandidates, availableFamilyNames),
          weight: preset.ui.weight,
        },
        chat: {
          westernFamily: resolveFontCandidate(preset.chat.westernCandidates, availableFamilyNames),
          cjkFamily: resolveFontCandidate(preset.chat.cjkCandidates, availableFamilyNames),
          weight: preset.chat.weight,
          strongWeight: preset.chat.strongWeight,
          fontSizePx: preset.chat.fontSizePx,
          lineHeight: preset.chat.lineHeight,
        },
        mono: {
          westernFamily: resolveFontCandidate(preset.mono.westernCandidates, availableFamilyNames),
          cjkFamily: resolveFontCandidate(preset.mono.cjkCandidates, availableFamilyNames),
          weight: preset.mono.weight,
        },
      },
    }));
  };

  const activePairingId = fonts.activePairingPresetId || (!fonts.enabled ? "system-default" : "");

  return (
    <div className="min-w-0 space-y-6">
      {/* 1. 统一字号与行距卡片（收口原分散在 3 处的字号设置） */}
      <section className="min-w-0 space-y-3">
        <AppearanceSectionHeader
          title="字号与行距"
          description="集中调节界面框架、聊天正文与代码块的字号和行距，顶部预览实时同步。"
        />
        <Card className="overflow-hidden rounded-xl border border-border bg-card py-0 shadow-none">
          <CardContent className="space-y-0 px-0">
            <div className="grid grid-cols-1 gap-4 px-4 py-4 sm:grid-cols-2">
              <div data-settings-search-id="settings.uiFontSize">
                <AppearanceSlider
                  label="界面整体字号"
                  ariaLabel="界面整体字号"
                  valueLabel={`${uiFontSizePx} px`}
                  min={MIN_UI_FONT_SIZE_PX}
                  max={MAX_UI_FONT_SIZE_PX}
                  step={1}
                  value={uiFontSizePx}
                  onChange={setUiFontSizePx}
                />
              </div>
              <div data-settings-search-id="settings.fontSize">
                <AppearanceSlider
                  label="代码块字号"
                  ariaLabel="代码块字号"
                  valueLabel={`${codePreviewSettings.fontSizePx} px`}
                  min={12}
                  max={20}
                  step={1}
                  value={codePreviewSettings.fontSizePx}
                  onChange={(fontSizePx) => setCodePreviewSettings({ fontSizePx })}
                />
              </div>
              <AppearanceSlider
                label="聊天正文字号"
                ariaLabel="聊天正文字号"
                valueLabel={`${fonts.chat.fontSizePx} px`}
                min={12}
                max={22}
                step={1}
                value={fonts.chat.fontSizePx}
                onChange={(fontSizePx) =>
                  updateConfig((prev) => ({
                    ...prev,
                    fonts: {
                      ...prev.fonts,
                      enabled: true,
                      activePairingPresetId: "",
                      chat: { ...prev.fonts.chat, fontSizePx },
                    },
                  }))
                }
              />
              <AppearanceSlider
                label="聊天正文行距"
                ariaLabel="聊天正文行距"
                valueLabel={fonts.chat.lineHeight.toFixed(2)}
                min={1.35}
                max={2.1}
                step={0.05}
                value={fonts.chat.lineHeight}
                onChange={(lineHeight) =>
                  updateConfig((prev) => ({
                    ...prev,
                    fonts: {
                      ...prev.fonts,
                      enabled: true,
                      activePairingPresetId: "",
                      chat: { ...prev.fonts.chat, lineHeight },
                    },
                  }))
                }
              />
            </div>

            {isMacDesktop ? (
              <AppearanceSettingRow
                label="字体抗锯齿平滑（macOS）"
                description="在 Retina 屏幕上使用更克制的子像素灰度抗锯齿渲染文字。"
                control={
                  <Switch
                    data-testid="font-smoothing-switch"
                    aria-label="字体抗锯齿平滑"
                    checked={fontSmoothingEnabled}
                    onCheckedChange={setFontSmoothingEnabled}
                  />
                }
              />
            ) : null}
          </CardContent>
        </Card>
      </section>

      {/* 2. 字体族与字重搭配 */}
      <section className="min-w-0 space-y-3">
        <AppearanceSectionHeader
          title="字体搭配与字重"
          description="一键应用推荐中英文字体组合，或分别细调界面 UI、聊天正文与等宽代码字体栈。"
        />

        <Card className="overflow-visible rounded-xl border border-border bg-card py-0 shadow-none">
          <CardContent className="space-y-0 px-0">
            {/* Header row */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-ui-base font-medium text-foreground">启用自定义字体栈</div>
                <div className="mt-0.5 text-ui-sm leading-5 text-foreground-subtle">
                  支持中英文双槽位混排与独立字重；关闭时自动恢复系统默认字体。
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadStatus === "loading"}
                  onClick={() => void loadLocalFonts()}
                >
                  <RefreshCw className={cn("size-3", loadStatus === "loading" && "animate-spin")} />
                  {loadStatus === "ready"
                    ? `${localFonts.length} 个本机字体`
                    : loadStatus === "denied"
                      ? "重新扫描字体"
                      : "扫描本机字体"}
                </Button>
                <Switch
                  aria-label="启用自定义字体栈"
                  checked={fonts.enabled}
                  onCheckedChange={(checked) =>
                    updateConfig((prev) => ({
                      ...prev,
                      fonts: { ...prev.fonts, enabled: checked },
                    }))
                  }
                />
              </div>
            </div>

            {/* Quick curated font pairing presets with active state */}
            <div className="space-y-2 border-t border-border px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-ui-xs font-medium text-foreground-subtle">一键字体搭配</span>
                <span className="text-ui-xs text-foreground-subtlest">
                  按本机已安装字体自动择优命中
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {BUILTIN_FONT_PAIRING_PRESETS.map((preset) => {
                  const active = activePairingId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyFontPairingPreset(preset)}
                      className={cn(
                        "flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors",
                        active
                          ? "border-brand bg-card ring-1 ring-brand/40"
                          : "border-border bg-surface/60 hover:border-border-hover hover:bg-hover",
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-ui-sm font-medium text-foreground">
                          {active ? <Check className="size-3.5 text-brand" /> : null}
                          {preset.name}
                        </span>
                        <span className="rounded-full bg-brand/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-brand">
                          {preset.badge}
                        </span>
                      </div>
                      <span className="text-ui-xs leading-snug text-foreground-subtle">
                        {preset.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Segmented font tier tabs + structured combobox fields */}
            {fonts.enabled ? (
              <div className="space-y-4 border-t border-border px-4 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="字体作用域"
                    className="inline-flex items-center rounded-lg border border-border bg-surface p-0.5"
                  >
                    {FONT_SCOPE_TABS.map((tab) => {
                      const active = activeScope === tab.id;
                      const customized = hasCustomScope(tab.id);
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setActiveScope(tab.id)}
                          className={cn(
                            "inline-flex h-6 items-center gap-1.5 rounded-md px-2.5 text-ui-xs font-medium transition-colors",
                            active
                              ? "bg-card text-foreground shadow-xs"
                              : "text-foreground-subtle hover:text-foreground",
                          )}
                        >
                          <span>{tab.label}</span>
                          {customized ? (
                            <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-ui-xs text-foreground-subtlest">
                    {activeScope === "ui"
                      ? "应用于侧栏、导航、菜单与按钮"
                      : activeScope === "chat"
                        ? "应用于对话正文、气泡与输入框"
                        : "应用于代码块、路径与终端输出"}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FontFamilyCombobox
                    label={activeScope === "mono" ? "代码西文字体" : "西文 / 数字字体"}
                    value={activeConfig.westernFamily}
                    placeholder={westernPlaceholder}
                    options={westernOptions}
                    onChange={(westernFamily) => updateActiveFont({ westernFamily })}
                  />
                  <FontFamilyCombobox
                    label={activeScope === "mono" ? "代码中文搭配" : "中文字体"}
                    value={activeConfig.cjkFamily}
                    placeholder={cjkPlaceholder}
                    options={cjkOptions}
                    onChange={(cjkFamily) => updateActiveFont({ cjkFamily })}
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-ui-sm font-medium text-foreground">字重</span>
                  <WeightSegmentPicker
                    value={activeConfig.weight}
                    onChange={(weight) => updateActiveFont({ weight })}
                  />
                </div>

                {activeScope === "chat" ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-ui-sm font-medium text-foreground">正文粗体强调</span>
                      <span className="font-mono text-ui-xs tabular-nums text-foreground-subtlest">
                        当前生效 {resolvedStrongWeight}
                      </span>
                    </div>
                    <div
                      role="group"
                      aria-label="正文粗体强调字重"
                      className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-surface p-0.5"
                    >
                      {STRONG_WEIGHT_OPTIONS.map((option) => {
                        const active = fonts.chat.strongWeight === option.value;
                        return (
                          <button
                            key={String(option.value)}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              updateConfig((prev) => ({
                                ...prev,
                                fonts: {
                                  ...prev.fonts,
                                  activePairingPresetId: "",
                                  chat: { ...prev.fonts.chat, strongWeight: option.value },
                                },
                              }))
                            }
                            className={cn(
                              "h-6 truncate rounded-md px-1.5 text-ui-xs font-medium transition-colors",
                              active
                                ? "bg-card text-foreground shadow-xs"
                                : "text-foreground-subtle hover:text-foreground",
                            )}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
