import { useEffect, useRef, useState } from "react";
import {
  Code2,
  Download,
  LayoutGrid,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Sun,
  Type,
  Upload,
} from "lucide-react";
import { cn } from "@/components/lib/utils.js";
import { Button } from "@/components/ui/button.js";
import { toast } from "@/components/ui/toast.js";
import type { CodePreviewSettings } from "@/store/index.js";
import type { Theme } from "@/useTheme.js";
import { AppearanceSectionHeader } from "./AppearancePrimitives.js";
import { ColorStudioCard } from "./ColorStudioCard.js";
import { FontCustomizeCard } from "./FontCustomizeCard.js";
import { CodeDisplaySection, CustomCssSection, ReadingLayoutSection } from "./LayoutAndCssCard.js";
import { LiveAppearancePreviewCard } from "./LiveAppearancePreviewCard.js";
import { useCustomAppearanceStore } from "./store.js";
import { ThemeCustomizeCard } from "./ThemeCustomizeCard.js";
import type { AppearanceTabId, CustomBaseMode } from "./types.js";

const APPEARANCE_TABS: Array<{
  id: AppearanceTabId;
  label: string;
  icon: typeof Palette;
}> = [
  { id: "theme", label: "主题与配色", icon: Palette },
  { id: "typography", label: "字体与字号", icon: Type },
  { id: "reading-code", label: "侧栏与代码", icon: LayoutGrid },
  { id: "advanced", label: "高级 CSS", icon: Code2 },
];

const THEME_MODE_SEGMENTS: Array<{
  value: Theme;
  label: string;
  icon: typeof Sun;
}> = [
  { value: "system", label: "跟随系统", icon: Monitor },
  { value: "zai-light", label: "浅色", icon: Sun },
  { value: "zai-dark", label: "深色", icon: Moon },
];

export function CustomAppearanceSettings({
  theme,
  resolvedMode,
  setTheme,
  uiFontSizePx,
  setUiFontSizePx,
  codePreviewSettings,
  setCodePreviewSettings,
  isMacDesktop,
  fontSmoothingEnabled,
  setFontSmoothingEnabled,
  requestedTab,
  onResetHostAppearance,
}: {
  theme: Theme;
  resolvedMode: CustomBaseMode;
  setTheme: (theme: Theme) => void;
  uiFontSizePx: number;
  setUiFontSizePx: (fontSizePx: number) => void;
  codePreviewSettings: CodePreviewSettings;
  setCodePreviewSettings: (settings: Partial<CodePreviewSettings>) => void;
  isMacDesktop: boolean;
  fontSmoothingEnabled: boolean;
  setFontSmoothingEnabled: (enabled: boolean) => void;
  requestedTab?: AppearanceTabId | null;
  onResetHostAppearance?: () => void;
}) {
  const config = useCustomAppearanceStore((state) => state.config);
  const importConfigJson = useCustomAppearanceStore((state) => state.importConfigJson);
  const resetAll = useCustomAppearanceStore((state) => state.resetAll);

  const [activeTab, setActiveTab] = useState<AppearanceTabId>(requestedTab ?? "theme");
  const [editingMode, setEditingMode] = useState<CustomBaseMode>(resolvedMode);
  const [referencePresetId, setReferencePresetId] = useState<string>(
    config.activePresetId !== "custom" ? config.activePresetId : "zcode-native",
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setEditingMode(resolvedMode);
  }, [resolvedMode]);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pi-zero-appearance-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast("已导出当前外观配置文件", { variant: "success" });
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      if (importConfigJson(text)) {
        toast("外观配置导入成功", { variant: "success" });
      } else {
        toast("配置文件格式不正确", { variant: "warning" });
      }
    } catch {
      toast("读取配置文件失败", { variant: "warning" });
    }
  };

  const handleResetAll = () => {
    resetAll();
    onResetHostAppearance?.();
    setReferencePresetId("zcode-native");
    toast("已恢复全部默认外观设置", { variant: "info" });
  };

  return (
    <div className="min-w-0 space-y-6" data-testid="appearance-settings-root">
      {/* 1. Unified Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* 3-way Theme Mode Segmented Control */}
        <div
          data-settings-search-id="settings.themeMode"
          role="group"
          aria-label="外观模式"
          className="inline-flex items-center rounded-lg border border-border bg-surface p-0.5"
        >
          {THEME_MODE_SEGMENTS.map(({ value, label, icon: Icon }) => {
            const active = theme === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTheme(value);
                  if (value === "zai-light") setEditingMode("light");
                  if (value === "zai-dark") setEditingMode("dark");
                }}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-ui-xs font-medium transition-colors",
                  active
                    ? "bg-card text-foreground shadow-xs"
                    : "text-foreground-subtle hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Import / Export / Unified Reset */}
        <div className="flex flex-wrap items-center gap-1">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleImportFile}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="border border-transparent text-foreground-subtle hover:border-border hover:text-foreground"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="size-3.5" />
            导入
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="border border-transparent text-foreground-subtle hover:border-border hover:text-foreground"
            onClick={handleExport}
          >
            <Download className="size-3.5" />
            导出
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="border border-transparent text-foreground-subtle hover:border-border hover:text-foreground"
            onClick={handleResetAll}
          >
            <RotateCcw className="size-3.5" />
            恢复默认
          </Button>
        </div>
      </div>

      {/* 2. Live Unified Chat + Markdown + Code Preview */}
      <LiveAppearancePreviewCard
        resolvedMode={resolvedMode}
        uiFontSizePx={uiFontSizePx}
        codePreviewSettings={codePreviewSettings}
      />

      {/* 3. 4-Tab Navigation Strip */}
      <div
        role="tablist"
        aria-label="外观设置分组"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1"
      >
        {APPEARANCE_TABS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          const hasCustomCssIndicator =
            id === "advanced" &&
            config.customCss.enabled &&
            config.customCss.code.trim().length > 0;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              data-testid={`appearance-tab-${id}`}
              aria-selected={active}
              onClick={() => setActiveTab(id)}
              className={cn(
                "inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-ui-sm font-medium transition-colors sm:flex-none",
                active
                  ? "bg-card text-foreground shadow-xs"
                  : "text-foreground-subtle hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              <span>{label}</span>
              {hasCustomCssIndicator ? (
                <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 4. Active Tab Panel */}
      {activeTab === "theme" ? (
        <div className="min-w-0 space-y-6">
          <ThemeCustomizeCard
            resolvedMode={resolvedMode}
            setTheme={setTheme}
            onApplyRecommendedCodeThemes={(themes) =>
              setCodePreviewSettings({
                lightTheme: themes.light,
                darkTheme: themes.dark,
              })
            }
            onPresetApplied={(presetId) => {
              setReferencePresetId(presetId);
              setEditingMode(resolvedMode);
            }}
          />
          <ColorStudioCard
            editingMode={editingMode}
            onEditingModeChange={setEditingMode}
            onPreviewModeSwitch={(mode) => {
              setTheme(mode === "light" ? "zai-light" : "zai-dark");
            }}
            referencePresetId={referencePresetId}
          />
        </div>
      ) : null}

      {activeTab === "typography" ? (
        <FontCustomizeCard
          uiFontSizePx={uiFontSizePx}
          setUiFontSizePx={setUiFontSizePx}
          codePreviewSettings={codePreviewSettings}
          setCodePreviewSettings={setCodePreviewSettings}
          isMacDesktop={isMacDesktop}
          fontSmoothingEnabled={fontSmoothingEnabled}
          setFontSmoothingEnabled={setFontSmoothingEnabled}
        />
      ) : null}

      {activeTab === "reading-code" ? (
        <div className="min-w-0 space-y-6">
          <section className="min-w-0 space-y-3">
            <AppearanceSectionHeader
              title="阅读栏宽与卡片密度"
              description="调节对话区最大行宽、隐藏拖拽条以及思考与工具卡片的紧凑程度。"
            />
            <ReadingLayoutSection />
          </section>
          <CodeDisplaySection
            codePreviewSettings={codePreviewSettings}
            setCodePreviewSettings={setCodePreviewSettings}
          />
        </div>
      ) : null}

      {activeTab === "advanced" ? <CustomCssSection /> : null}
    </div>
  );
}
