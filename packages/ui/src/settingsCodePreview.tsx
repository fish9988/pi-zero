import { useContext, useMemo } from "react";
import type { Theme } from "@/useTheme.js";
import { resolveTheme } from "@/useTheme.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS, type CodePreviewSettings } from "@/store/index.js";
import { DEFAULT_UI_FONT_SIZE_PX } from "@/lib/uiFontSize.js";
import { CustomAppearanceSettings } from "@/custom-appearance/index.js";
import type { AppearanceTabId } from "@/custom-appearance/contract.js";
import { SettingsSearchTargetContext, type SettingsSearchId } from "@/settings-search/index.js";

function mapSearchTargetToAppearanceTab(
  searchId: SettingsSearchId | undefined,
): AppearanceTabId | null {
  switch (searchId) {
    case "settings.themeMode":
      return "theme";
    case "settings.uiFontSize":
    case "settings.fontSize":
    case "settings.fontSmoothing":
      return "typography";
    case "settings.lightTheme":
    case "settings.darkTheme":
    case "settings.showLineNumbers":
    case "settings.wrapLongLines":
      return "reading-code";
    default:
      return null;
  }
}

export function AppearanceSectionContent({
  codePreviewSettings,
  setCodePreviewSettings,
  theme,
  setTheme,
  uiFontSizePx,
  setUiFontSizePx,
  isMacDesktop,
  fontSmoothingEnabled,
  setFontSmoothingEnabled,
}: {
  codePreviewSettings: CodePreviewSettings;
  setCodePreviewSettings: (settings: Partial<CodePreviewSettings>) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  isMacDesktop: boolean;
  fontSmoothingEnabled: boolean;
  setFontSmoothingEnabled: (enabled: boolean) => void;
  uiFontSizePx: number;
  setUiFontSizePx: (fontSizePx: number) => void;
}) {
  const activePreviewMode = resolveTheme(theme);
  const searchTarget = useContext(SettingsSearchTargetContext);
  const requestedTab = useMemo(
    () => mapSearchTargetToAppearanceTab(searchTarget?.id),
    [searchTarget?.id],
  );

  return (
    <CustomAppearanceSettings
      theme={theme}
      resolvedMode={activePreviewMode}
      setTheme={setTheme}
      uiFontSizePx={uiFontSizePx}
      setUiFontSizePx={setUiFontSizePx}
      codePreviewSettings={codePreviewSettings}
      setCodePreviewSettings={setCodePreviewSettings}
      isMacDesktop={isMacDesktop}
      fontSmoothingEnabled={fontSmoothingEnabled}
      setFontSmoothingEnabled={setFontSmoothingEnabled}
      requestedTab={requestedTab}
      onResetHostAppearance={() => {
        setTheme("system");
        setUiFontSizePx(DEFAULT_UI_FONT_SIZE_PX);
        setCodePreviewSettings({ ...DEFAULT_CODE_PREVIEW_SETTINGS });
      }}
    />
  );
}
