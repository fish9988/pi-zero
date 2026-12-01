import { create } from "zustand";
import { BUNDLED_FONT_FAMILIES } from "./bundledFonts.js";
import { derivePaletteFromSeeds, extractSeedsFromColors } from "./colorEngine.js";
import {
  BUILTIN_APPEARANCE_PRESETS,
  BUILTIN_FONT_PAIRING_PRESETS,
  DEFAULT_CUSTOM_APPEARANCE_CONFIG,
  DEFAULT_DARK_COLORS,
  DEFAULT_DARK_SEEDS,
  DEFAULT_LIGHT_COLORS,
  DEFAULT_LIGHT_SEEDS,
} from "./presets.js";
import type {
  ChatStrongWeight,
  CustomAppearanceConfig,
  CustomBaseMode,
  CustomColorScheme,
  CustomThemeColorOverrides,
  PaletteEdgeStyle,
  PaletteSeedMode,
  SidebarDensity,
  ThemeDesignLanguage,
} from "./types.js";

const STORAGE_KEY = "zcode-custom-appearance-v1";
export const CHAT_WIDTH_MIN_PX = 640;
export const CHAT_WIDTH_MAX_PX = 1680;
export const CHAT_WIDTH_DEFAULT_PX = 960;
export const MAX_CUSTOM_SCHEMES = 12;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function readNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function readChatStrongWeight(value: unknown, fallback: ChatStrongWeight): ChatStrongWeight {
  if (value === "auto" || value === 600 || value === 700) return value;
  return fallback;
}

function readEdgeStyle(value: unknown, fallback: PaletteEdgeStyle): PaletteEdgeStyle {
  return value === "surface" || value === "highlight" ? value : fallback;
}

function readSidebarDensity(value: unknown, fallback: SidebarDensity): SidebarDensity {
  return value === "compact" || value === "relaxed" ? value : fallback;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function normalizeSeeds(raw: unknown, fallback: PaletteSeedMode): PaletteSeedMode {
  if (!isRecord(raw)) return { ...fallback };
  const sidebar =
    typeof raw.sidebar === "string" && raw.sidebar.trim() ? raw.sidebar.trim() : undefined;
  const bubble =
    typeof raw.bubble === "string" && raw.bubble.trim() ? raw.bubble.trim() : undefined;
  return {
    accent: readString(raw.accent, fallback.accent),
    canvas: readString(raw.canvas, fallback.canvas),
    text: readString(raw.text, fallback.text),
    code: readString(raw.code, fallback.code),
    link: readString(raw.link, fallback.link),
    ...(sidebar ? { sidebar } : {}),
    ...(bubble ? { bubble } : {}),
  };
}

function normalizeColors(
  raw: unknown,
  fallback: CustomThemeColorOverrides,
): CustomThemeColorOverrides {
  if (!isRecord(raw)) return { ...fallback };
  const brand = readString(raw.brand, fallback.brand);
  const foreground = readString(raw.foreground, fallback.foreground);
  const foregroundSubtle = readString(raw.foregroundSubtle, fallback.foregroundSubtle);
  return {
    background: readString(raw.background, fallback.background),
    sidebar: readString(raw.sidebar, fallback.sidebar),
    card: readString(raw.card, fallback.card),
    input: readString(raw.input, fallback.input),
    userBubble: readString(raw.userBubble, fallback.userBubble),
    brand,
    foreground,
    foregroundSubtle,
    border: readString(raw.border, fallback.border),
    markdownHeading: readString(raw.markdownHeading, fallback.markdownHeading || foreground),
    markdownStrong: readString(raw.markdownStrong, fallback.markdownStrong || foreground),
    markdownLink: readString(raw.markdownLink, brand || fallback.markdownLink),
    markdownCodeText: readString(raw.markdownCodeText, fallback.markdownCodeText),
    markdownCodeBg: readString(raw.markdownCodeBg, fallback.markdownCodeBg),
    markdownQuote: readString(raw.markdownQuote, foregroundSubtle || fallback.markdownQuote),
  };
}

function normalizeCustomSchemes(raw: unknown): CustomColorScheme[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomColorScheme[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = readString(item.id, "").trim();
    const name = readString(item.name, "").trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: name.slice(0, 32),
      edges: readEdgeStyle(item.edges, "highlight"),
      light: normalizeSeeds(item.light, DEFAULT_LIGHT_SEEDS),
      dark: normalizeSeeds(item.dark, DEFAULT_DARK_SEEDS),
    });
    if (out.length >= MAX_CUSTOM_SCHEMES) break;
  }
  return out;
}

export function normalizeCustomAppearanceConfig(raw: unknown): CustomAppearanceConfig {
  const def = DEFAULT_CUSTOM_APPEARANCE_CONFIG;
  if (!isRecord(raw)) return structuredClone(def);

  const rawWallpaper = isRecord(raw.wallpaper) ? raw.wallpaper : {};
  const rawFonts = isRecord(raw.fonts) ? raw.fonts : {};
  const rawStacks = isRecord(rawFonts.stacks) ? rawFonts.stacks : {};
  const rawUiFont = isRecord(rawFonts.ui) ? rawFonts.ui : {};
  const rawChatFont = isRecord(rawFonts.chat) ? rawFonts.chat : {};
  const rawMonoFont = isRecord(rawFonts.mono) ? rawFonts.mono : {};
  const rawLayout = isRecord(raw.layout) ? raw.layout : {};
  const rawCss = isRecord(raw.customCss) ? raw.customCss : {};

  const chatMaxWidthPx =
    rawLayout.chatMaxWidthPx === null
      ? null
      : typeof rawLayout.chatMaxWidthPx === "number" && Number.isFinite(rawLayout.chatMaxWidthPx)
        ? Math.round(
            Math.min(CHAT_WIDTH_MAX_PX, Math.max(CHAT_WIDTH_MIN_PX, rawLayout.chatMaxWidthPx)),
          )
        : def.layout.chatMaxWidthPx;

  const designLanguage: ThemeDesignLanguage =
    raw.designLanguage === "claude" ||
    raw.designLanguage === "m3" ||
    raw.designLanguage === "fluent" ||
    raw.designLanguage === "liquid-glass"
      ? raw.designLanguage
      : "default";

  const activePresetId = readString(raw.activePresetId, def.activePresetId);
  const matchedBuiltin = BUILTIN_APPEARANCE_PRESETS.find((item) => item.id === activePresetId);
  const customSchemes = normalizeCustomSchemes(raw.customSchemes);

  // 如果读取的是旧版（无 lightSeeds/darkSeeds）且处于内置预设，优先升级到新版精调种子色，自动修正历史脏粉/棕框配色
  const hasExplicitSeeds = isRecord(raw.lightSeeds) && isRecord(raw.darkSeeds);
  const fallbackLightColors = normalizeColors(raw.lightColors, DEFAULT_LIGHT_COLORS);
  const fallbackDarkColors = normalizeColors(raw.darkColors, DEFAULT_DARK_COLORS);

  const lightSeeds = hasExplicitSeeds
    ? normalizeSeeds(raw.lightSeeds, DEFAULT_LIGHT_SEEDS)
    : matchedBuiltin
      ? { ...matchedBuiltin.lightSeeds }
      : extractSeedsFromColors(fallbackLightColors);

  const darkSeeds = hasExplicitSeeds
    ? normalizeSeeds(raw.darkSeeds, DEFAULT_DARK_SEEDS)
    : matchedBuiltin
      ? { ...matchedBuiltin.darkSeeds }
      : extractSeedsFromColors(fallbackDarkColors);

  const lightColors = hasExplicitSeeds
    ? derivePaletteFromSeeds(lightSeeds, "light")
    : matchedBuiltin
      ? derivePaletteFromSeeds(matchedBuiltin.lightSeeds, "light")
      : fallbackLightColors;

  const darkColors = hasExplicitSeeds
    ? derivePaletteFromSeeds(darkSeeds, "dark")
    : matchedBuiltin
      ? derivePaletteFromSeeds(matchedBuiltin.darkSeeds, "dark")
      : fallbackDarkColors;

  const uiWest = readString(rawUiFont.westernFamily, def.fonts.ui.westernFamily);
  const uiCjk = readString(rawUiFont.cjkFamily, def.fonts.ui.cjkFamily);
  const chatWest = readString(rawChatFont.westernFamily, def.fonts.chat.westernFamily);
  const chatCjk = readString(rawChatFont.cjkFamily, def.fonts.chat.cjkFamily);
  const monoWest = readString(rawMonoFont.westernFamily, def.fonts.mono.westernFamily);
  const monoCjk = readString(rawMonoFont.cjkFamily, def.fonts.mono.cjkFamily);

  const uiStack = isRecord(rawFonts.stacks)
    ? readStringArray(rawStacks.ui)
    : [uiWest, uiCjk].filter(Boolean);
  const chatStack = isRecord(rawFonts.stacks)
    ? readStringArray(rawStacks.chat)
    : [chatWest, chatCjk].filter(Boolean);
  const monoStack = isRecord(rawFonts.stacks)
    ? readStringArray(rawStacks.mono)
    : [monoWest, monoCjk].filter(Boolean);

  return {
    version: 1,
    activePresetId,
    designLanguage,
    paletteEdges: readEdgeStyle(raw.paletteEdges, matchedBuiltin?.edges ?? def.paletteEdges),
    enableCustomColors: readBoolean(raw.enableCustomColors, def.enableCustomColors),
    lightSeeds,
    darkSeeds,
    lightColors,
    darkColors,
    customSchemes,
    wallpaper: {
      enabled: readBoolean(rawWallpaper.enabled, def.wallpaper.enabled),
      imageUrl: readString(rawWallpaper.imageUrl, def.wallpaper.imageUrl),
      blurPx: readNumber(rawWallpaper.blurPx, def.wallpaper.blurPx, 0, 40),
      overlayOpacity: readNumber(
        rawWallpaper.overlayOpacity,
        def.wallpaper.overlayOpacity,
        0.2,
        0.96,
      ),
      surfaceOpacity: readNumber(
        rawWallpaper.surfaceOpacity,
        def.wallpaper.surfaceOpacity,
        0.45,
        1,
      ),
    },
    fonts: {
      enabled: readBoolean(rawFonts.enabled, def.fonts.enabled),
      activePairingPresetId: readString(
        rawFonts.activePairingPresetId,
        def.fonts.activePairingPresetId ?? "",
      ),
      stacks: {
        ui: uiStack,
        chat: chatStack,
        mono: monoStack,
      },
      ui: {
        westernFamily: uiWest,
        cjkFamily: uiCjk,
        weight: readNumber(rawUiFont.weight, def.fonts.ui.weight, 300, 800),
      },
      chat: {
        westernFamily: chatWest,
        cjkFamily: chatCjk,
        weight: readNumber(rawChatFont.weight, def.fonts.chat.weight, 300, 800),
        strongWeight: readChatStrongWeight(rawChatFont.strongWeight, def.fonts.chat.strongWeight),
        fontSizePx: readNumber(rawChatFont.fontSizePx, def.fonts.chat.fontSizePx, 12, 22),
        lineHeight: readNumber(rawChatFont.lineHeight, def.fonts.chat.lineHeight, 1.3, 2.2),
      },
      mono: {
        westernFamily: monoWest,
        cjkFamily: monoCjk,
        weight: readNumber(rawMonoFont.weight, def.fonts.mono.weight, 300, 800),
      },
    },
    layout: {
      chatMaxWidthPx,
      enableResizeHandle: readBoolean(rawLayout.enableResizeHandle, def.layout.enableResizeHandle),
      wideCodeBlocks: readBoolean(rawLayout.wideCodeBlocks, def.layout.wideCodeBlocks),
      compactProcessCards: readBoolean(
        rawLayout.compactProcessCards,
        def.layout.compactProcessCards,
      ),
      sidebarDensity: readSidebarDensity(rawLayout.sidebarDensity, def.layout.sidebarDensity),
    },
    customCss: {
      enabled: readBoolean(rawCss.enabled, def.customCss.enabled),
      code: readString(rawCss.code, def.customCss.code),
    },
  };
}

function readInitialConfig(): CustomAppearanceConfig {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return structuredClone(DEFAULT_CUSTOM_APPEARANCE_CONFIG);
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_CUSTOM_APPEARANCE_CONFIG);
    return normalizeCustomAppearanceConfig(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_CUSTOM_APPEARANCE_CONFIG);
  }
}

function detectInitialSafeMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("safemode") === "1";
  } catch {
    return false;
  }
}

function persistConfig(config: CustomAppearanceConfig): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // 忽略配额或隐私模式下的写入异常
  }
}

function pickAvailableStack(
  candidates: readonly string[],
  availableFamilies: readonly string[],
): string[] {
  if (candidates.length === 0) return [];
  const bundledSet = new Set<string>(BUNDLED_FONT_FAMILIES.map((f) => f.toLowerCase()));
  if (availableFamilies.length === 0) return [...candidates];
  const availableMap = new Map<string, string>();
  for (const name of availableFamilies) {
    const k = name.trim().toLowerCase();
    if (k && !availableMap.has(k)) availableMap.set(k, name.trim());
  }
  const picked: string[] = [];
  for (const cand of candidates) {
    const lower = cand.toLowerCase();
    if (bundledSet.has(lower)) {
      picked.push(cand);
    } else if (availableMap.has(lower)) {
      picked.push(availableMap.get(lower)!);
    }
  }
  return picked.length > 0 ? picked : [...candidates];
}

interface CustomAppearanceState {
  config: CustomAppearanceConfig;
  safeModeActive: boolean;
  updateConfig: (updater: (prev: CustomAppearanceConfig) => CustomAppearanceConfig) => void;
  setColor: (mode: CustomBaseMode, key: keyof CustomThemeColorOverrides, value: string) => void;
  setSeedColor: (
    mode: CustomBaseMode,
    key: "accent" | "canvas" | "text" | "code" | "link",
    value: string,
  ) => void;
  setPaletteEdges: (edges: PaletteEdgeStyle) => void;
  setDesignLanguage: (language: ThemeDesignLanguage) => void;
  applyPreset: (presetId: string) => CustomBaseMode | null;
  createCustomScheme: (name?: string, baseId?: string) => string | null;
  duplicateScheme: (sourceId: string) => string | null;
  renameCustomScheme: (schemeId: string, name: string) => void;
  deleteCustomScheme: (schemeId: string) => void;
  setFontStack: (scope: "ui" | "chat" | "mono", stack: string[]) => void;
  applyTypefacePreset: (presetId: string, availableFamilies?: readonly string[]) => void;
  setChatMaxWidthPx: (widthPx: number | null) => void;
  toggleSafeMode: (force?: boolean) => void;
  importConfigJson: (jsonText: string) => boolean;
  resetAll: () => void;
  syncFromStorage: () => void;
}

export const useCustomAppearanceStore = create<CustomAppearanceState>((set, get) => ({
  config: readInitialConfig(),
  safeModeActive: detectInitialSafeMode(),

  updateConfig: (updater) => {
    const next = normalizeCustomAppearanceConfig(updater(get().config));
    persistConfig(next);
    set({ config: next });
  },

  setColor: (mode, key, value) => {
    get().updateConfig((prev) => ({
      ...prev,
      activePresetId: "custom",
      enableCustomColors: true,
      lightColors: mode === "light" ? { ...prev.lightColors, [key]: value } : prev.lightColors,
      darkColors: mode === "dark" ? { ...prev.darkColors, [key]: value } : prev.darkColors,
    }));
  },

  setSeedColor: (mode, key, value) => {
    get().updateConfig((prev) => {
      const nextLightSeeds: PaletteSeedMode =
        mode === "light"
          ? {
              ...prev.lightSeeds,
              [key]: value,
              // 修改画布色时清除固定侧栏/气泡覆写，让中性层自动随新画布派生
              ...(key === "canvas" ? { sidebar: undefined, bubble: undefined } : {}),
            }
          : prev.lightSeeds;
      const nextDarkSeeds: PaletteSeedMode =
        mode === "dark"
          ? {
              ...prev.darkSeeds,
              [key]: value,
              ...(key === "canvas" ? { sidebar: undefined, bubble: undefined } : {}),
            }
          : prev.darkSeeds;

      const isEditingCustom = prev.customSchemes.some((item) => item.id === prev.activePresetId);
      const nextCustomSchemes = isEditingCustom
        ? prev.customSchemes.map((item) =>
            item.id === prev.activePresetId
              ? { ...item, light: nextLightSeeds, dark: nextDarkSeeds }
              : item,
          )
        : prev.customSchemes;

      return {
        ...prev,
        activePresetId: isEditingCustom ? prev.activePresetId : "custom",
        enableCustomColors: true,
        lightSeeds: nextLightSeeds,
        darkSeeds: nextDarkSeeds,
        lightColors: derivePaletteFromSeeds(nextLightSeeds, "light"),
        darkColors: derivePaletteFromSeeds(nextDarkSeeds, "dark"),
        customSchemes: nextCustomSchemes,
      };
    });
  },

  setPaletteEdges: (edges) => {
    get().updateConfig((prev) => {
      const isEditingCustom = prev.customSchemes.some((item) => item.id === prev.activePresetId);
      const nextCustomSchemes = isEditingCustom
        ? prev.customSchemes.map((item) =>
            item.id === prev.activePresetId ? { ...item, edges } : item,
          )
        : prev.customSchemes;
      return {
        ...prev,
        paletteEdges: edges,
        customSchemes: nextCustomSchemes,
      };
    });
  },

  setDesignLanguage: (designLanguage) => {
    get().updateConfig((prev) => ({
      ...prev,
      designLanguage,
    }));
  },

  applyPreset: (presetId) => {
    const current = get().config;
    const customScheme = current.customSchemes.find((item) => item.id === presetId);
    if (customScheme) {
      get().updateConfig((prev) => ({
        ...prev,
        activePresetId: customScheme.id,
        paletteEdges: customScheme.edges,
        enableCustomColors: true,
        lightSeeds: { ...customScheme.light },
        darkSeeds: { ...customScheme.dark },
        lightColors: derivePaletteFromSeeds(customScheme.light, "light"),
        darkColors: derivePaletteFromSeeds(customScheme.dark, "dark"),
      }));
      return null;
    }

    const preset = BUILTIN_APPEARANCE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return null;

    get().updateConfig((prev) => {
      // 切到带默认字体气质的主题（如 Claude）且用户尚未手动开启自定义字体时，自动激活内置字体栈，开箱即好看
      let nextFonts = prev.fonts;
      if (
        preset.autoTypefacePresetId &&
        !prev.fonts.enabled &&
        !prev.fonts.stacks?.ui.length &&
        !prev.fonts.stacks?.chat.length &&
        !prev.fonts.stacks?.mono.length
      ) {
        const fontPreset = BUILTIN_FONT_PAIRING_PRESETS.find(
          (item) => item.id === preset.autoTypefacePresetId,
        );
        if (fontPreset) {
          nextFonts = {
            ...prev.fonts,
            enabled: true,
            activePairingPresetId: fontPreset.id,
            stacks: {
              ui: [...(fontPreset.ui.stackCandidates ?? [])],
              chat: [...(fontPreset.chat.stackCandidates ?? [])],
              mono: [...(fontPreset.mono.stackCandidates ?? [])],
            },
            ui: { ...prev.fonts.ui, weight: fontPreset.ui.weight },
            chat: {
              ...prev.fonts.chat,
              weight: fontPreset.chat.weight,
              strongWeight: fontPreset.chat.strongWeight,
              fontSizePx: fontPreset.chat.fontSizePx,
              lineHeight: fontPreset.chat.lineHeight,
            },
            mono: { ...prev.fonts.mono, weight: fontPreset.mono.weight },
          };
        }
      }

      return {
        ...prev,
        activePresetId: preset.id,
        designLanguage: preset.designLanguage,
        paletteEdges: preset.edges,
        enableCustomColors: preset.patch.enableCustomColors,
        lightSeeds: { ...preset.lightSeeds },
        darkSeeds: { ...preset.darkSeeds },
        lightColors: derivePaletteFromSeeds(preset.lightSeeds, "light"),
        darkColors: derivePaletteFromSeeds(preset.darkSeeds, "dark"),
        fonts: nextFonts,
        layout: preset.patch.layout ? { ...prev.layout, ...preset.patch.layout } : prev.layout,
      };
    });
    return preset.recommendedMode;
  },

  createCustomScheme: (name, baseId) => {
    const prev = get().config;
    if (prev.customSchemes.length >= MAX_CUSTOM_SCHEMES) return null;
    const basePreset = baseId
      ? BUILTIN_APPEARANCE_PRESETS.find((item) => item.id === baseId)
      : null;
    const baseCustom = baseId ? prev.customSchemes.find((item) => item.id === baseId) : null;

    const light = baseCustom
      ? { ...baseCustom.light }
      : basePreset
        ? { ...basePreset.lightSeeds }
        : { ...prev.lightSeeds };
    const dark = baseCustom
      ? { ...baseCustom.dark }
      : basePreset
        ? { ...basePreset.darkSeeds }
        : { ...prev.darkSeeds };
    const edges = baseCustom?.edges ?? basePreset?.edges ?? prev.paletteEdges;

    const id = `scheme-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const schemeName =
      name?.trim() ||
      (baseCustom
        ? `${baseCustom.name} 副本`
        : basePreset
          ? `${basePreset.name} 副本`
          : `自定义方案 ${prev.customSchemes.length + 1}`);

    const newScheme: CustomColorScheme = {
      id,
      name: schemeName.slice(0, 32),
      edges,
      light,
      dark,
    };

    get().updateConfig((current) => ({
      ...current,
      activePresetId: id,
      paletteEdges: edges,
      enableCustomColors: true,
      lightSeeds: light,
      darkSeeds: dark,
      lightColors: derivePaletteFromSeeds(light, "light"),
      darkColors: derivePaletteFromSeeds(dark, "dark"),
      customSchemes: [...current.customSchemes, newScheme],
    }));
    return id;
  },

  duplicateScheme: (sourceId) => get().createCustomScheme(undefined, sourceId),

  renameCustomScheme: (schemeId, name) => {
    const trimmed = name.trim().slice(0, 32);
    if (!trimmed) return;
    get().updateConfig((prev) => ({
      ...prev,
      customSchemes: prev.customSchemes.map((item) =>
        item.id === schemeId ? { ...item, name: trimmed } : item,
      ),
    }));
  },

  deleteCustomScheme: (schemeId) => {
    get().updateConfig((prev) => {
      const remaining = prev.customSchemes.filter((item) => item.id !== schemeId);
      if (prev.activePresetId !== schemeId) {
        return { ...prev, customSchemes: remaining };
      }
      const fallback = BUILTIN_APPEARANCE_PRESETS[0]!;
      return {
        ...prev,
        activePresetId: fallback.id,
        paletteEdges: fallback.edges,
        enableCustomColors: fallback.patch.enableCustomColors,
        lightSeeds: { ...fallback.lightSeeds },
        darkSeeds: { ...fallback.darkSeeds },
        lightColors: derivePaletteFromSeeds(fallback.lightSeeds, "light"),
        darkColors: derivePaletteFromSeeds(fallback.darkSeeds, "dark"),
        customSchemes: remaining,
      };
    });
  },

  setFontStack: (scope, stack) => {
    get().updateConfig((prev) => ({
      ...prev,
      fonts: {
        ...prev.fonts,
        enabled: true,
        activePairingPresetId: "",
        stacks: {
          ui: prev.fonts.stacks?.ui ?? [],
          chat: prev.fonts.stacks?.chat ?? [],
          mono: prev.fonts.stacks?.mono ?? [],
          [scope]: stack,
        },
      },
    }));
  },

  applyTypefacePreset: (presetId, availableFamilies = []) => {
    const preset = BUILTIN_FONT_PAIRING_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    const isSystemReset = preset.id === "system-default";
    get().updateConfig((prev) => ({
      ...prev,
      fonts: {
        ...prev.fonts,
        enabled: !isSystemReset,
        activePairingPresetId: preset.id,
        stacks: {
          ui: isSystemReset
            ? []
            : pickAvailableStack(preset.ui.stackCandidates ?? [], availableFamilies),
          chat: isSystemReset
            ? []
            : pickAvailableStack(preset.chat.stackCandidates ?? [], availableFamilies),
          mono: isSystemReset
            ? []
            : pickAvailableStack(preset.mono.stackCandidates ?? [], availableFamilies),
        },
        ui: {
          westernFamily: "",
          cjkFamily: "",
          weight: preset.ui.weight,
        },
        chat: {
          westernFamily: "",
          cjkFamily: "",
          weight: preset.chat.weight,
          strongWeight: preset.chat.strongWeight,
          fontSizePx: preset.chat.fontSizePx,
          lineHeight: preset.chat.lineHeight,
        },
        mono: {
          westernFamily: "",
          cjkFamily: "",
          weight: preset.mono.weight,
        },
      },
    }));
  },

  setChatMaxWidthPx: (widthPx) => {
    get().updateConfig((prev) => ({
      ...prev,
      layout: {
        ...prev.layout,
        chatMaxWidthPx:
          widthPx === null
            ? null
            : Math.round(Math.min(CHAT_WIDTH_MAX_PX, Math.max(CHAT_WIDTH_MIN_PX, widthPx))),
      },
    }));
  },

  toggleSafeMode: (force) => {
    set((state) => ({
      safeModeActive: force !== undefined ? force : !state.safeModeActive,
    }));
  },

  importConfigJson: (jsonText) => {
    try {
      const parsed: unknown = JSON.parse(jsonText);
      const next = normalizeCustomAppearanceConfig(parsed);
      persistConfig(next);
      set({ config: next });
      return true;
    } catch {
      return false;
    }
  },

  resetAll: () => {
    const fresh = structuredClone(DEFAULT_CUSTOM_APPEARANCE_CONFIG);
    persistConfig(fresh);
    set({ config: fresh, safeModeActive: false });
  },

  syncFromStorage: () => {
    set({ config: readInitialConfig() });
  },
}));
