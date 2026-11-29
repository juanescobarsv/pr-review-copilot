/**
 * Dark theme values from app/tokens.css, for renderers that cannot read CSS variables (the Open Graph
 * image is drawn by Satori). `dark-tokens.test.ts` fails if these drift from tokens.css.
 */
export const DARK_TOKENS = {
  bg: "#0b0b0c",
  surface: "#111113",
  border: "#232327",
  text: "#ededef",
  "text-2": "#a3a3ad",
  accent: "#8c96ff",
} as const;
