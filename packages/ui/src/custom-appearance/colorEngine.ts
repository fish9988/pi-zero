import type { CustomBaseMode, CustomThemeColorOverrides, PaletteSeedMode } from "./types.js";

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      Number.parseInt(clean[0]! + clean[0]!, 16),
      Number.parseInt(clean[1]! + clean[1]!, 16),
      Number.parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** 按比例混合两个 hex 颜色：weightA=1 为纯 hexA，weightA=0 为纯 hexB。 */
export function mixHex(hexA: string, hexB: string, weightA: number): string {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return hexA;
  const w = Math.max(0, Math.min(1, weightA));
  return rgbToHex(a[0] * w + b[0] * (1 - w), a[1] * w + b[1] * (1 - w), a[2] * w + b[2] * (1 - w));
}

function srgbChannelToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function computeRelativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0.5;
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

/** 按 WCAG 2.1 标准计算前景与背景的对比度（1.0 ~ 21.0）。 */
export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = computeRelativeLuminance(fgHex);
  const l2 = computeRelativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function resolveContrastForeground(bgHex: string): string {
  return computeRelativeLuminance(bgHex) > 0.42 ? "#141413" : "#ffffff";
}

/**
 * 根据 5 个核心种子色（强调色、画布、正文、行内代码、链接）确定性派生全套界面语义色。
 * 中性表面（侧栏、卡片、气泡、边框）一律基于画布与文字色阶推导，绝不混入强调色造成脏粉/偏色。
 */
export function derivePaletteFromSeeds(
  seeds: PaletteSeedMode,
  mode: CustomBaseMode,
): CustomThemeColorOverrides {
  const isDark = mode === "dark";
  const canvas = seeds.canvas;
  const text = seeds.text;

  const sidebar =
    seeds.sidebar && parseHexRgb(seeds.sidebar)
      ? seeds.sidebar
      : isDark
        ? mixHex(canvas, "#ffffff", 0.96)
        : mixHex(canvas, text, 0.968);

  const card = isDark ? mixHex(canvas, "#ffffff", 0.945) : mixHex(canvas, "#ffffff", 0.25);
  const input = isDark ? mixHex(canvas, "#ffffff", 0.925) : mixHex(canvas, "#ffffff", 0.15);

  const userBubble =
    seeds.bubble && parseHexRgb(seeds.bubble)
      ? seeds.bubble
      : isDark
        ? mixHex(canvas, text, 0.925)
        : mixHex(canvas, text, 0.945);

  const foregroundSubtle = isDark ? mixHex(text, canvas, 0.63) : mixHex(text, canvas, 0.6);
  const border = isDark ? mixHex(canvas, text, 0.87) : mixHex(canvas, text, 0.89);
  const markdownCodeBg = isDark ? mixHex(canvas, text, 0.915) : mixHex(canvas, text, 0.942);
  const markdownQuote = isDark ? mixHex(text, canvas, 0.62) : mixHex(text, canvas, 0.58);

  return {
    background: canvas,
    sidebar,
    card,
    input,
    userBubble,
    brand: seeds.accent,
    foreground: text,
    foregroundSubtle,
    border,
    markdownHeading: text,
    markdownStrong: text,
    markdownLink: seeds.link,
    markdownCodeText: seeds.code,
    markdownCodeBg,
    markdownQuote,
  };
}

export function extractSeedsFromColors(colors: CustomThemeColorOverrides): PaletteSeedMode {
  return {
    accent: colors.brand,
    canvas: colors.background,
    text: colors.foreground,
    code: colors.markdownCodeText,
    link: colors.markdownLink,
    sidebar: colors.sidebar,
    bubble: colors.userBubble,
  };
}

export interface SeedContrastCheck {
  ratio: number;
  minRatio: number;
  ok: boolean;
}

export interface PaletteContrastReport {
  text: SeedContrastCheck;
  code: SeedContrastCheck;
  link: SeedContrastCheck;
  accent: SeedContrastCheck;
}

export function evaluateSeedContrasts(
  seeds: PaletteSeedMode,
  mode: CustomBaseMode,
): PaletteContrastReport {
  const derived = derivePaletteFromSeeds(seeds, mode);
  const accentFg = resolveContrastForeground(seeds.accent);
  const make = (fg: string, bg: string, minRatio: number): SeedContrastCheck => {
    const ratio = computeContrastRatio(fg, bg);
    return { ratio, minRatio, ok: ratio >= minRatio };
  };
  return {
    text: make(seeds.text, seeds.canvas, 4.5),
    code: make(seeds.code, derived.markdownCodeBg, 4.5),
    link: make(seeds.link, seeds.canvas, 4.5),
    accent: make(accentFg, seeds.accent, 3.0),
  };
}
