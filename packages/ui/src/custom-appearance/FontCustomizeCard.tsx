import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Plus, RefreshCw, RotateCcw, Search, X } from "lucide-react";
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
  BUNDLED_FONT_INTER,
  BUNDLED_FONT_JETBRAINS_MONO,
  BUNDLED_FONT_NOTO_SERIF,
} from "./bundledFonts.js";
import {
  FALLBACK_CJK_FONTS,
  FALLBACK_MONO_FONTS,
  FALLBACK_WESTERN_FONTS,
  querySystemLocalFonts,
  type LocalFontEntry,
  type LocalFontLoadStatus,
} from "./fontLoader.js";
import { BUILTIN_FONT_PAIRING_PRESETS } from "./presets.js";
import { useCustomAppearanceStore } from "./store.js";
import { resolveChatStrongWeight } from "./styleEngine.js";
import type { ChatStrongWeight } from "./types.js";

type FontScope = "ui" | "chat" | "mono";

const FONT_SCOPE_TABS: Array<{ id: FontScope; label: string }> = [
  { id: "ui", label: "界面 UI" },
  { id: "chat", label: "聊天正文" },
  { id: "mono", label: "等宽代码" },
];

const RECOMMENDED_BY_SCOPE: Record<FontScope, string[]> = {
  ui: [
    BUNDLED_FONT_INTER,
    "Sarasa UI SC",
    "Noto Sans CJK SC",
    "HarmonyOS Sans SC",
    "PingFang SC",
    "Microsoft YaHei UI",
  ],
  chat: [
    BUNDLED_FONT_INTER,
    BUNDLED_FONT_NOTO_SERIF,
    "Sarasa UI SC",
    "Noto Serif CJK SC",
    "Noto Sans CJK SC",
    "LXGW WenKai",
    "Source Han Serif SC",
  ],
  mono: [
    BUNDLED_FONT_JETBRAINS_MONO,
    "Sarasa Term SC",
    "JetBrains Mono",
    "Cascadia Mono",
    "Fira Code",
    "Noto Sans CJK SC",
  ],
};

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

function OrderedFontStackEditor({
  scopeLabel,
  stack,
  recommendedOptions,
  systemOptions,
  onChange,
}: {
  scopeLabel: string;
  stack: string[];
  recommendedOptions: string[];
  systemOptions: string[];
  onChange: (next: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [dropdownOpen]);

  const pinnedSet = useMemo(() => new Set(stack.map((item) => item.toLowerCase())), [stack]);
  const normalizedQuery = query.trim().toLowerCase();

  const filteredRecommended = useMemo(
    () =>
      recommendedOptions.filter(
        (family) =>
          !pinnedSet.has(family.toLowerCase()) &&
          (!normalizedQuery || family.toLowerCase().includes(normalizedQuery)),
      ),
    [normalizedQuery, pinnedSet, recommendedOptions],
  );

  const recommendedSet = useMemo(
    () => new Set(recommendedOptions.map((item) => item.toLowerCase())),
    [recommendedOptions],
  );

  const filteredSystem = useMemo(
    () =>
      systemOptions
        .filter(
          (family) =>
            !pinnedSet.has(family.toLowerCase()) &&
            !recommendedSet.has(family.toLowerCase()) &&
            (!normalizedQuery || family.toLowerCase().includes(normalizedQuery)),
        )
        .slice(0, 80),
    [normalizedQuery, pinnedSet, recommendedSet, systemOptions],
  );

  const addFamily = (family: string) => {
    const trimmed = family.trim();
    if (!trimmed) return;
    if (pinnedSet.has(trimmed.toLowerCase())) return;
    onChange([...stack, trimmed]);
    setQuery("");
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= stack.length) return;
    const next = [...stack];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) {
      next.splice(target, 0, moved);
      onChange(next);
    }
  };

  const removeItem = (index: number) => {
    onChange(stack.filter((_, i) => i !== index));
  };

  const canAddCustom =
    query.trim().length > 0 &&
    !pinnedSet.has(normalizedQuery) &&
    !filteredRecommended.some((f) => f.toLowerCase() === normalizedQuery) &&
    !filteredSystem.some((f) => f.toLowerCase() === normalizedQuery);

  return (
    <div className="space-y-3">
      {/* Pinned ordered stack */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-ui-xs font-medium text-foreground-subtle">
            {scopeLabel}置顶顺序 · {stack.length} 个（靠前优先命中）
          </span>
          {stack.length > 0 ? (
            <button
              type="button"
              onClick={() => onChange([])}
              className="inline-flex items-center gap-1 text-ui-xs text-foreground-subtle transition-colors hover:text-foreground"
            >
              <RotateCcw className="size-3" />
              清空恢复默认
            </button>
          ) : null}
        </div>

        {stack.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface/40 px-3 py-2 text-ui-xs text-foreground-subtlest">
            当前跟随系统默认回退栈；在下方搜索或选择字体添加到优先级列表。
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface/40">
            {stack.map((family, index) => (
              <div
                key={family}
                className="flex items-center justify-between gap-2 px-3 py-1.5 transition-colors hover:bg-hover"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="w-5 shrink-0 font-mono text-[11px] tabular-nums text-foreground-subtlest">
                    #{index + 1}
                  </span>
                  <span
                    className="truncate text-ui-sm font-medium text-foreground"
                    style={{ fontFamily: `"${family}", system-ui, sans-serif` }}
                  >
                    {family}
                  </span>
                  {family.startsWith("PiZero ") ? (
                    <span className="shrink-0 rounded-md bg-brand/10 px-1.5 py-0.5 text-[10px] font-medium text-brand">
                      内置
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={index === 0}
                    aria-label={`上移 ${family}`}
                    onClick={() => moveItem(index, -1)}
                  >
                    <ArrowUp className="size-3" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={index === stack.length - 1}
                    aria-label={`下移 ${family}`}
                    onClick={() => moveItem(index, 1)}
                  >
                    <ArrowDown className="size-3" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`移除 ${family}`}
                    onClick={() => removeItem(index)}
                  >
                    <X className="size-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Grouped searchable picker */}
      <div ref={pickerRef} className="relative">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-subtlest" />
          <Input
            size="default"
            value={query}
            placeholder="搜索推荐或本机字体，或直接输入字体家族名添加…"
            onFocus={() => setDropdownOpen(true)}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              if (!dropdownOpen) setDropdownOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setDropdownOpen(false);
                event.currentTarget.blur();
              } else if (event.key === "Enter") {
                event.preventDefault();
                if (filteredRecommended.length > 0 && filteredRecommended[0]) {
                  addFamily(filteredRecommended[0]);
                } else if (filteredSystem.length > 0 && filteredSystem[0]) {
                  addFamily(filteredSystem[0]);
                } else if (query.trim()) {
                  addFamily(query.trim());
                }
              }
            }}
            className="pl-8 pr-8"
          />
          {query ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
              className="absolute inset-y-0 right-2 flex items-center text-foreground-subtle hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>

        {dropdownOpen ? (
          <div className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
            {canAddCustom ? (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => addFamily(query.trim())}
                className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-ui-sm font-medium text-brand hover:bg-hover"
              >
                <Plus className="size-3.5" />
                添加 “{query.trim()}”
              </button>
            ) : null}

            {filteredRecommended.length > 0 ? (
              <div className="py-1">
                <div className="px-2.5 py-1 text-[11px] font-medium text-foreground-subtlest">
                  推荐字体
                </div>
                {filteredRecommended.map((family) => (
                  <button
                    key={family}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => addFamily(family)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-ui-sm text-foreground transition-colors hover:bg-hover"
                    style={{ fontFamily: `"${family}", system-ui, sans-serif` }}
                  >
                    <span className="truncate">{family}</span>
                    <Plus className="size-3.5 shrink-0 text-foreground-subtle" />
                  </button>
                ))}
              </div>
            ) : null}

            {filteredSystem.length > 0 ? (
              <div className="border-t border-border py-1">
                <div className="px-2.5 py-1 text-[11px] font-medium text-foreground-subtlest">
                  本机字体（{systemOptions.length}）
                </div>
                {filteredSystem.map((family) => (
                  <button
                    key={family}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => addFamily(family)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-ui-sm text-foreground transition-colors hover:bg-hover"
                    style={{ fontFamily: `"${family}", system-ui, sans-serif` }}
                  >
                    <span className="truncate">{family}</span>
                    <Plus className="size-3.5 shrink-0 text-foreground-subtle" />
                  </button>
                ))}
              </div>
            ) : null}

            {filteredRecommended.length === 0 && filteredSystem.length === 0 && !canAddCustom ? (
              <div className="px-2.5 py-2 text-ui-xs text-foreground-subtlest">没有匹配的字体</div>
            ) : null}
          </div>
        ) : null}
      </div>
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
  const setFontStack = useCustomAppearanceStore((state) => state.setFontStack);
  const applyTypefacePreset = useCustomAppearanceStore((state) => state.applyTypefacePreset);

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

  const systemOptionsByScope = useMemo(() => {
    const allFallback = Array.from(
      new Set([...FALLBACK_CJK_FONTS, ...FALLBACK_WESTERN_FONTS, ...FALLBACK_MONO_FONTS]),
    );
    if (localFonts.length === 0) {
      return { ui: allFallback, chat: allFallback, mono: FALLBACK_MONO_FONTS };
    }
    const textSorted = [
      ...localFonts.filter((f) => f.isLikelyCjk).map((f) => f.family),
      ...localFonts.filter((f) => !f.isLikelyCjk).map((f) => f.family),
    ];
    const monoSorted = [
      ...localFonts.filter((f) => f.isLikelyMono).map((f) => f.family),
      ...localFonts.filter((f) => !f.isLikelyMono).map((f) => f.family),
    ];
    return { ui: textSorted, chat: textSorted, mono: monoSorted };
  }, [localFonts]);

  const activeConfig = fonts[activeScope];
  const activeStack = fonts.stacks?.[activeScope] ?? [];
  const availableFamilyNames = loadStatus === "ready" ? localFonts.map((f) => f.family) : [];
  const resolvedStrongWeight = resolveChatStrongWeight(fonts.chat.weight, fonts.chat.strongWeight);
  const activePairingId = fonts.activePairingPresetId || (!fonts.enabled ? "system-default" : "");

  const hasCustomScope = (scope: FontScope): boolean => {
    const stack = fonts.stacks?.[scope] ?? [];
    const target = fonts[scope];
    return (
      stack.length > 0 || Boolean(target.westernFamily || target.cjkFamily || target.weight !== 400)
    );
  };

  return (
    <div className="min-w-0 space-y-6">
      {/* 1. 统一字号与行距 */}
      <section className="min-w-0 space-y-3">
        <AppearanceSectionHeader
          title="字号与行距"
          description="集中调节界面、聊天正文与代码块字号，顶部样板实时同步。"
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

      {/* 2. 内置字体风格 & 有序字体栈 */}
      <section className="min-w-0 space-y-3">
        <AppearanceSectionHeader
          title="字体风格与有序字体栈"
          description="已内置 Inter / Noto Serif / JetBrains Mono 可变字体，支持搜索本机字体并自定义置顶优先级。"
        />

        <Card className="overflow-visible rounded-xl border border-border bg-card py-0 shadow-none">
          <CardContent className="space-y-0 px-0">
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-ui-base font-medium text-foreground">启用自定义字体栈</div>
                <div className="mt-0.5 text-ui-sm leading-5 text-foreground-subtle">
                  关闭时回到系统默认排版；开启后按各角色置顶顺序渲染。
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
                  {loadStatus === "ready" ? `${localFonts.length} 个本机字体` : "扫描本机字体"}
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

            {/* 4 One-Click Typeface Presets */}
            <div className="space-y-2 border-t border-border px-4 py-3">
              <span className="text-ui-xs font-medium text-foreground-subtle">一键字体风格</span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {BUILTIN_FONT_PAIRING_PRESETS.map((preset) => {
                  const active = activePairingId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyTypefacePreset(preset.id, availableFamilyNames)}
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

            {/* Ordered Stack Editor per role */}
            {fonts.enabled ? (
              <div className="space-y-4 border-t border-border px-4 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="字体角色"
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

                <OrderedFontStackEditor
                  scopeLabel={
                    FONT_SCOPE_TABS.find((t) => t.id === activeScope)?.label ?? activeScope
                  }
                  stack={activeStack}
                  recommendedOptions={RECOMMENDED_BY_SCOPE[activeScope]}
                  systemOptions={systemOptionsByScope[activeScope]}
                  onChange={(nextStack) => setFontStack(activeScope, nextStack)}
                />

                <div className="space-y-1.5">
                  <span className="text-ui-sm font-medium text-foreground">字重</span>
                  <WeightSegmentPicker
                    value={activeConfig.weight}
                    onChange={(weight) =>
                      updateConfig((prev) => ({
                        ...prev,
                        fonts: {
                          ...prev.fonts,
                          activePairingPresetId: "",
                          [activeScope]: { ...prev.fonts[activeScope], weight },
                        },
                      }))
                    }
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
