/** Bidi controls (Trojan Source), zero-width, soft-hyphen, invisible-operator and tag characters that must never render invisibly. */
const HIDDEN =
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u{1D173}-\u{1D17A}]/gu;

/** Replaces invisible and direction-changing characters with a visible marker such as `⟨U+202E⟩`. */
export function revealHidden(text: string): string {
  return text.replace(HIDDEN, (ch) => {
    const hex = (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    return `⟨U+${hex}⟩`;
  });
}

/** Longest rendered row of diff text. */
export const MAX_ROW_CHARS = 2000;

/** Reveals hidden characters, then cuts the result (token expansion included) at `max` chars. */
export function safeRowText(text: string, max = MAX_ROW_CHARS): string {
  const cut = cutAt(text, max);
  const shown = revealHidden(cut);
  const over = shown.length > max || cut.length < text.length;
  return over ? `${cutAt(shown, max)}\u2026[line cut]` : shown;
}

/** Slices at `n` UTF-16 units without leaving half of a surrogate pair. */
function cutAt(s: string, n: number): string {
  if (s.length <= n) return s;
  const last = s.charCodeAt(n - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? n - 1 : n);
}
