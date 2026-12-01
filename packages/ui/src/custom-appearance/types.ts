import type { BundledTheme } from "shiki";

export type CustomBaseMode = "light" | "dark";
export type ThemeDesignLanguage = "default" | "claude" | "m3" | "fluent" | "liquid-glass";
export type AppearanceTabId = "theme" | "typography" | "reading-code" | "advanced";
export type PaletteEdgeStyle = "highlight" | "surface";
export type SidebarDensity = "relaxed" | "compact";

export interface PaletteSeedMode {
  accent: string;
  canvas: string;
  text: string;
  code: string;
  link: string;
  sidebar?: string;
  bubble?: string;
}

export interface CustomColorScheme {
  id: string;
  name: string;
  edges: PaletteEdgeStyle;
  light: PaletteSeedMode;
  dark: PaletteSeedMode;
  recommendedCodeThemes?: {
    light: BundledTheme;
    dark: BundledTheme;
  };
}

export interface CustomThemeColorOverrides {
  background: string;
  sidebar: string;
  card: string;
  input: string;
  userBubble: string;
  brand: string;
  foreground: string;
  foregroundSubtle: string;
  border: string;
  /** 聊天 Markdown 语义层级色 */
  markdownHeading: string;
  markdownStrong: string;
  markdownLink: string;
  markdownCodeText: string;
  markdownCodeBg: string;
  markdownQuote: string;
}

export interface CustomWallpaperConfig {
  enabled: boolean;
  imageUrl: string;
  blurPx: number;
  overlayOpacity: number;
  surfaceOpacity: number;
}

export type ChatStrongWeight = "auto" | 600 | 700;

export interface FontPairConfig {
  westernFamily: string;
  cjkFamily: string;
  weight: number;
}

export interface FontStacksConfig {
  ui: string[];
  chat: string[];
  mono: string[];
}

export interface CustomFontsConfig {
  enabled: boolean;
  /** 最近一次应用的字体搭配预设 ID；手动调整字体后清空 */
  activePairingPresetId?: string;
  /** 按优先级排列的角色字体栈（置顶优先，空数组回退到旧双槽或默认栈） */
  stacks?: FontStacksConfig;
  ui: FontPairConfig;
  chat: FontPairConfig & {
    strongWeight: ChatStrongWeight;
    fontSizePx: number;
    lineHeight: number;
  };
  mono: FontPairConfig;
}

export interface FontPairingPreset {
  id: string;
  name: string;
  badge: string;
  description: string;
  ui: {
    westernCandidates: string[];
    cjkCandidates: string[];
    stackCandidates?: string[];
    weight: number;
  };
  chat: {
    westernCandidates: string[];
    cjkCandidates: string[];
    stackCandidates?: string[];
    weight: number;
    strongWeight: ChatStrongWeight;
    fontSizePx: number;
    lineHeight: number;
  };
  mono: {
    westernCandidates: string[];
    cjkCandidates: string[];
    stackCandidates?: string[];
    weight: number;
  };
}

export interface CustomLayoutConfig {
  /** null 表示跟随 Pi Zero 原生响应式断点宽度 */
  chatMaxWidthPx: number | null;
  enableResizeHandle: boolean;
  /** 宽屏时普通文字维持舒适阅读行宽，代码块/表格/工具卡吃满聊天栏宽度 */
  wideCodeBlocks: boolean;
  /** 思考块与工具调用卡片采用更省空间的紧凑排版 */
  compactProcessCards: boolean;
  /** 左侧任务栏行距密度：relaxed 贴近 Claude Desktop 呼吸感，compact 容纳更多会话 */
  sidebarDensity: SidebarDensity;
}

export interface CustomCssConfig {
  enabled: boolean;
  code: string;
}

export interface CustomAppearanceConfig {
  version: 1;
  activePresetId: string;
  designLanguage: ThemeDesignLanguage;
  paletteEdges: PaletteEdgeStyle;
  enableCustomColors: boolean;
  lightSeeds: PaletteSeedMode;
  darkSeeds: PaletteSeedMode;
  lightColors: CustomThemeColorOverrides;
  darkColors: CustomThemeColorOverrides;
  customSchemes: CustomColorScheme[];
  wallpaper: CustomWallpaperConfig;
  fonts: CustomFontsConfig;
  layout: CustomLayoutConfig;
  customCss: CustomCssConfig;
}

export interface AppearancePreset {
  id: string;
  name: string;
  badge: string;
  description: string;
  designLanguage: ThemeDesignLanguage;
  edges: PaletteEdgeStyle;
  recommendedMode: CustomBaseMode;
  autoTypefacePresetId?: string;
  recommendedCodeThemes?: {
    light: BundledTheme;
    dark: BundledTheme;
  };
  lightSeeds: PaletteSeedMode;
  darkSeeds: PaletteSeedMode;
  patch: {
    enableCustomColors: boolean;
    lightColors?: Partial<CustomThemeColorOverrides>;
    darkColors?: Partial<CustomThemeColorOverrides>;
    layout?: Partial<CustomLayoutConfig>;
    customCss?: Partial<CustomCssConfig>;
  };
}
