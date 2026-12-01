const interVariableUrl = new URL("./fonts/InterVariable.woff2", import.meta.url).href;
const notoSerifVariableUrl = new URL("./fonts/NotoSerifVariable.woff2", import.meta.url).href;
const jetBrainsMonoVariableUrl = new URL("./fonts/JetBrainsMonoVariable.woff2", import.meta.url)
  .href;
const jetBrainsMonoItalicUrl = new URL("./fonts/JetBrainsMonoItalicVariable.woff2", import.meta.url)
  .href;

export const BUNDLED_FONT_INTER = "PiZero Inter";
export const BUNDLED_FONT_NOTO_SERIF = "PiZero Noto Serif";
export const BUNDLED_FONT_JETBRAINS_MONO = "PiZero JetBrains Mono";

export const BUNDLED_FONT_FAMILIES = [
  BUNDLED_FONT_INTER,
  BUNDLED_FONT_NOTO_SERIF,
  BUNDLED_FONT_JETBRAINS_MONO,
] as const;

const LATIN_UNICODE_RANGE =
  "U+000D, U+0020-007E, U+00A0-017F, U+0192, U+01CD-01D4, U+01E2-01EB, U+01F4-01FF, U+0218-021B, U+0227, U+022F-0237, U+0245, U+0259, U+028C, U+02B0-02BC, U+02C6-02C7, U+02CD, U+02D8-02DD, U+02E1-02E3, U+0300-0304, U+0306-0313, U+0323-0328, U+0331, U+03A9, U+03C0, U+2012-2015, U+2018-2022, U+2026, U+2030-2034, U+2039-203D, U+2044, U+20AC, U+2122, U+2190-2193, U+2212, U+2248, U+2260, U+2264-2265";

export function buildBundledFontFacesCss(): string {
  return [
    `@font-face {\n  font-family: "${BUNDLED_FONT_INTER}";\n  src: url("${interVariableUrl}") format("woff2");\n  font-weight: 100 900;\n  font-style: normal;\n  font-display: swap;\n  unicode-range: ${LATIN_UNICODE_RANGE};\n}`,
    `@font-face {\n  font-family: "${BUNDLED_FONT_NOTO_SERIF}";\n  src: url("${notoSerifVariableUrl}") format("woff2");\n  font-weight: 100 900;\n  font-style: normal;\n  font-display: swap;\n  unicode-range: ${LATIN_UNICODE_RANGE};\n}`,
    `@font-face {\n  font-family: "${BUNDLED_FONT_JETBRAINS_MONO}";\n  src: url("${jetBrainsMonoVariableUrl}") format("woff2");\n  font-weight: 100 800;\n  font-style: normal;\n  font-display: swap;\n}`,
    `@font-face {\n  font-family: "${BUNDLED_FONT_JETBRAINS_MONO}";\n  src: url("${jetBrainsMonoItalicUrl}") format("woff2");\n  font-weight: 100 800;\n  font-style: italic;\n  font-display: swap;\n}`,
  ].join("\n");
}
