import {
  BUNDLED_FONT_INTER,
  BUNDLED_FONT_JETBRAINS_MONO,
  BUNDLED_FONT_NOTO_SERIF,
} from "./bundledFonts.js";
import { derivePaletteFromSeeds } from "./colorEngine.js";
import type {
  AppearancePreset,
  CustomAppearanceConfig,
  CustomThemeColorOverrides,
  FontPairingPreset,
  PaletteSeedMode,
} from "./types.js";

export const DEFAULT_LIGHT_SEEDS: PaletteSeedMode = {
  accent: "#0066dd",
  canvas: "#f8f8f8",
  text: "#171717",
  code: "#1e293b",
  link: "#0066dd",
  sidebar: "#f0f0f0",
  bubble: "#ececee",
};

export const DEFAULT_DARK_SEEDS: PaletteSeedMode = {
  accent: "#38bdf8",
  canvas: "#17181c",
  text: "#e5e7eb",
  code: "#e2e8f0",
  link: "#38bdf8",
  sidebar: "#111215",
  bubble: "#2a2d35",
};

export const DEFAULT_LIGHT_COLORS: CustomThemeColorOverrides = derivePaletteFromSeeds(
  DEFAULT_LIGHT_SEEDS,
  "light",
);

export const DEFAULT_DARK_COLORS: CustomThemeColorOverrides = derivePaletteFromSeeds(
  DEFAULT_DARK_SEEDS,
  "dark",
);

export const DEFAULT_CUSTOM_APPEARANCE_CONFIG: CustomAppearanceConfig = {
  version: 1,
  activePresetId: "zcode-native",
  designLanguage: "default",
  paletteEdges: "highlight",
  enableCustomColors: false,
  lightSeeds: { ...DEFAULT_LIGHT_SEEDS },
  darkSeeds: { ...DEFAULT_DARK_SEEDS },
  lightColors: { ...DEFAULT_LIGHT_COLORS },
  darkColors: { ...DEFAULT_DARK_COLORS },
  customSchemes: [],
  wallpaper: {
    enabled: false,
    imageUrl: "",
    blurPx: 14,
    overlayOpacity: 0.78,
    surfaceOpacity: 0.88,
  },
  fonts: {
    enabled: false,
    activePairingPresetId: "system-default",
    stacks: {
      ui: [],
      chat: [],
      mono: [],
    },
    ui: {
      westernFamily: "",
      cjkFamily: "",
      weight: 400,
    },
    chat: {
      westernFamily: "",
      cjkFamily: "",
      weight: 400,
      strongWeight: "auto",
      fontSizePx: 15,
      lineHeight: 1.68,
    },
    mono: {
      westernFamily: "",
      cjkFamily: "",
      weight: 400,
    },
  },
  layout: {
    chatMaxWidthPx: null,
    enableResizeHandle: true,
    wideCodeBlocks: false,
    compactProcessCards: false,
    sidebarDensity: "relaxed",
  },
  customCss: {
    enabled: true,
    code: "",
  },
};

function makeSeedPreset(
  spec: Omit<AppearancePreset, "patch"> & { enableCustomColors?: boolean },
): AppearancePreset {
  const enableCustomColors = spec.enableCustomColors ?? true;
  return {
    ...spec,
    patch: {
      enableCustomColors,
      lightColors: derivePaletteFromSeeds(spec.lightSeeds, "light"),
      darkColors: derivePaletteFromSeeds(spec.darkSeeds, "dark"),
    },
  };
}

export const BUILTIN_APPEARANCE_PRESETS: AppearancePreset[] = [
  makeSeedPreset({
    id: "claude-code-desktop",
    name: "Claude",
    badge: "经典复刻",
    description: "纯白/暖炭画布、纯净中性选中态、深墨行内代码与克制陶土橙点缀。",
    designLanguage: "claude",
    edges: "highlight",
    recommendedMode: "light",
    autoTypefacePresetId: "claude-classic",
    recommendedCodeThemes: { light: "vitesse-light", dark: "vitesse-dark" },
    lightSeeds: {
      accent: "#d97757",
      canvas: "#ffffff",
      text: "#161616",
      code: "#161616",
      link: "#184f95",
      sidebar: "#fafafa",
      bubble: "#f4f2f3",
    },
    darkSeeds: {
      accent: "#d97757",
      canvas: "#191919",
      text: "#fdfdfd",
      code: "#fdfdfd",
      link: "#8ab4f8",
      sidebar: "#1f1f1f",
      bubble: "#272726",
    },
  }),
  makeSeedPreset({
    id: "deepseek-crystal",
    name: "DeepSeek",
    badge: "澄澈蓝",
    description: "微蓝素纸画布、清爽蓝调气泡与平色描边，干练通透。",
    designLanguage: "fluent",
    edges: "surface",
    recommendedMode: "light",
    recommendedCodeThemes: { light: "github-light", dark: "github-dark" },
    lightSeeds: {
      accent: "#4d6bfe",
      canvas: "#fbfcff",
      text: "#131416",
      code: "#0f1115",
      link: "#3b56d9",
      sidebar: "#f7f9ff",
      bubble: "#ecf0ff",
    },
    darkSeeds: {
      accent: "#4d6bfe",
      canvas: "#13161d",
      text: "#f4f9ff",
      code: "#eef1f8",
      link: "#8fa4ff",
      sidebar: "#161a23",
      bubble: "#262b36",
    },
  }),
  makeSeedPreset({
    id: "parchment",
    name: "羊皮纸",
    badge: "暖纸护眼",
    description: "温润米白羊皮纸与深焙暖褐双模式，低眩光、长时间阅读舒适。",
    designLanguage: "claude",
    edges: "highlight",
    recommendedMode: "light",
    recommendedCodeThemes: { light: "vitesse-light", dark: "vitesse-dark" },
    lightSeeds: {
      accent: "#b5673a",
      canvas: "#f7f1e3",
      text: "#100c04",
      code: "#2a241c",
      link: "#8f4a1c",
    },
    darkSeeds: {
      accent: "#c97b4b",
      canvas: "#1d1a16",
      text: "#fffef9",
      code: "#f3ecdf",
      link: "#e3a676",
    },
  }),
  makeSeedPreset({
    id: "forest-eye-care",
    name: "森林",
    badge: "久看护眼",
    description: "柔绿浅纸与深松炭绿双模式，自然舒缓不刺眼。",
    designLanguage: "m3",
    edges: "surface",
    recommendedMode: "light",
    recommendedCodeThemes: { light: "vitesse-light", dark: "vitesse-dark" },
    lightSeeds: {
      accent: "#3f8f6f",
      canvas: "#f7fbf7",
      text: "#101310",
      code: "#14201a",
      link: "#256b50",
    },
    darkSeeds: {
      accent: "#48a37f",
      canvas: "#151a17",
      text: "#f7fffa",
      code: "#e9f2ec",
      link: "#7fcfae",
    },
  }),
  makeSeedPreset({
    id: "dusk",
    name: "暮色",
    badge: "柔和薰衣草",
    description: "微紫素白与深暮夜空配色，柔和层次配合 M3 大圆角质感极佳。",
    designLanguage: "m3",
    edges: "surface",
    recommendedMode: "light",
    recommendedCodeThemes: { light: "catppuccin-latte", dark: "catppuccin-mocha" },
    lightSeeds: {
      accent: "#8a6ae6",
      canvas: "#faf8ff",
      text: "#121116",
      code: "#17132a",
      link: "#5b3fc4",
    },
    darkSeeds: {
      accent: "#9b7ef0",
      canvas: "#18161f",
      text: "#fcf9ff",
      code: "#efecfa",
      link: "#b3a1ff",
    },
  }),
  makeSeedPreset({
    id: "rose",
    name: "蔷薇",
    badge: "柔玫高光",
    description: "极淡樱白与深酒暗红双模式，高光微描边轻盈不甜腻。",
    designLanguage: "liquid-glass",
    edges: "highlight",
    recommendedMode: "light",
    recommendedCodeThemes: { light: "min-light", dark: "min-dark" },
    lightSeeds: {
      accent: "#d4577c",
      canvas: "#fdf1f2",
      text: "#140c0d",
      code: "#24141a",
      link: "#a8325a",
    },
    darkSeeds: {
      accent: "#df6b8e",
      canvas: "#1d1618",
      text: "#fff9fc",
      code: "#f8ecef",
      link: "#f29bb4",
    },
  }),
  makeSeedPreset({
    id: "zcode-native",
    name: "Pi Zero 原生",
    badge: "原生默认",
    description: "还原系统原生明暗配色，仅保留你自定义的字体、侧栏与阅读布局。",
    designLanguage: "default",
    edges: "surface",
    recommendedMode: "dark",
    enableCustomColors: false,
    recommendedCodeThemes: { light: "github-light", dark: "github-dark" },
    lightSeeds: { ...DEFAULT_LIGHT_SEEDS },
    darkSeeds: { ...DEFAULT_DARK_SEEDS },
  }),
];

export const BUILTIN_FONT_PAIRING_PRESETS: FontPairingPreset[] = [
  {
    id: "claude-classic",
    name: "Claude 经典 · 开箱内置",
    badge: "默认推荐",
    description: "内置 Inter Variable + JetBrains Mono 可变字体，搭配系统清晰中文无衬线。",
    ui: {
      westernCandidates: [BUNDLED_FONT_INTER],
      cjkCandidates: [
        "Sarasa UI SC",
        "Noto Sans CJK SC",
        "Source Han Sans SC",
        "PingFang SC",
        "Microsoft YaHei UI",
      ],
      stackCandidates: [BUNDLED_FONT_INTER, "Sarasa UI SC", "Noto Sans CJK SC"],
      weight: 400,
    },
    chat: {
      westernCandidates: [BUNDLED_FONT_INTER],
      cjkCandidates: [
        "Sarasa UI SC",
        "Noto Sans CJK SC",
        "Source Han Sans SC",
        "PingFang SC",
        "Microsoft YaHei UI",
      ],
      stackCandidates: [BUNDLED_FONT_INTER, "Sarasa UI SC", "Noto Sans CJK SC"],
      weight: 400,
      strongWeight: 600,
      fontSizePx: 15,
      lineHeight: 1.7,
    },
    mono: {
      westernCandidates: [BUNDLED_FONT_JETBRAINS_MONO],
      cjkCandidates: ["Sarasa Term SC", "Noto Sans CJK SC", "Microsoft YaHei UI"],
      stackCandidates: [BUNDLED_FONT_JETBRAINS_MONO, "Sarasa Term SC", "Noto Sans CJK SC"],
      weight: 400,
    },
  },
  {
    id: "editorial-serif",
    name: "Claude 书卷 · 衬线正文",
    badge: "出版阅读感",
    description: "内置 Noto Serif Variable 正文衬线 + Inter 界面无衬线，长文阅读极舒服。",
    ui: {
      westernCandidates: [BUNDLED_FONT_INTER],
      cjkCandidates: ["Sarasa UI SC", "Noto Sans CJK SC", "Microsoft YaHei UI"],
      stackCandidates: [BUNDLED_FONT_INTER, "Sarasa UI SC", "Noto Sans CJK SC"],
      weight: 400,
    },
    chat: {
      westernCandidates: [BUNDLED_FONT_NOTO_SERIF],
      cjkCandidates: ["Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", "Songti SC"],
      stackCandidates: [
        BUNDLED_FONT_NOTO_SERIF,
        "Noto Serif CJK SC",
        "Source Han Serif SC",
        "LXGW WenKai",
      ],
      weight: 400,
      strongWeight: 600,
      fontSizePx: 15,
      lineHeight: 1.74,
    },
    mono: {
      westernCandidates: [BUNDLED_FONT_JETBRAINS_MONO],
      cjkCandidates: ["Sarasa Term SC", "Noto Sans CJK SC"],
      stackCandidates: [BUNDLED_FONT_JETBRAINS_MONO, "Sarasa Term SC", "Noto Sans CJK SC"],
      weight: 400,
    },
  },
  {
    id: "sarasa-clean",
    name: "更纱清晰 · 全字重统一",
    badge: "中英等高",
    description: "更纱黑体中英同源等高与真粗斜体，高分屏代码与中文混排统一不割裂。",
    ui: {
      westernCandidates: [],
      cjkCandidates: [
        "Sarasa UI SC",
        "Sarasa Gothic SC",
        "Noto Sans CJK SC",
        "HarmonyOS Sans SC",
        "Microsoft YaHei UI",
      ],
      stackCandidates: ["Sarasa UI SC", "Sarasa Gothic SC", BUNDLED_FONT_INTER, "Noto Sans CJK SC"],
      weight: 400,
    },
    chat: {
      westernCandidates: [],
      cjkCandidates: [
        "Sarasa UI SC",
        "Sarasa Gothic SC",
        "Noto Sans CJK SC",
        "HarmonyOS Sans SC",
        "Microsoft YaHei UI",
      ],
      stackCandidates: ["Sarasa UI SC", "Sarasa Gothic SC", BUNDLED_FONT_INTER, "Noto Sans CJK SC"],
      weight: 400,
      strongWeight: 600,
      fontSizePx: 15,
      lineHeight: 1.68,
    },
    mono: {
      westernCandidates: [BUNDLED_FONT_JETBRAINS_MONO, "Cascadia Mono", "Sarasa Term SC"],
      cjkCandidates: ["Sarasa Term SC", "Sarasa UI SC", "Noto Sans CJK SC"],
      stackCandidates: ["Sarasa Term SC", BUNDLED_FONT_JETBRAINS_MONO, "Noto Sans CJK SC"],
      weight: 400,
    },
  },
  {
    id: "system-default",
    name: "系统原生默认",
    badge: "清空自定义",
    description: "清空自定义字体栈并回到操作系统默认字体排版。",
    ui: {
      westernCandidates: [],
      cjkCandidates: [],
      stackCandidates: [],
      weight: 400,
    },
    chat: {
      westernCandidates: [],
      cjkCandidates: [],
      stackCandidates: [],
      weight: 400,
      strongWeight: "auto",
      fontSizePx: 14,
      lineHeight: 1.65,
    },
    mono: {
      westernCandidates: [],
      cjkCandidates: [],
      stackCandidates: [],
      weight: 400,
    },
  },
];

export const CUSTOM_CSS_SNIPPETS: Array<{
  id: string;
  label: string;
  code: string;
}> = [
  {
    id: "soft-bubbles",
    label: "圆润用户气泡 + 微阴影",
    code: `[data-v4-user-input-bubble="true"] {\n  border-radius: 16px;\n  box-shadow: 0 2px 10px rgb(0 0 0 / 5%);\n}`,
  },
  {
    id: "relax-spacing",
    label: "加大 AI 回复段落间距",
    code: `[data-conversation-selectable="true"] p {\n  margin-block: 0.7em;\n}`,
  },
  {
    id: "code-card-radius",
    label: "代码块更圆润边界",
    code: `[data-streamdown="code-block"] {\n  border-radius: 12px;\n  overflow: hidden;\n}`,
  },
];
