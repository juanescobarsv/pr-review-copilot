/**
 * Neutralisation of text that will be posted to GitHub. The review content derives from untrusted
 * PR content, so nothing here may notify people, load remote resources or smuggle invisible text.
 */

// Same set as components/review/reveal-hidden.ts, plus control characters other than tab/newline.
const HIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u{1D173}-\u{1D17A}]/gu;

const FULLWIDTH_AT = "＠";
const FULLWIDTH_HASH = "＃";
const LINK_REMOVED = "[link removed]";

/** Shows invisible and direction-changing characters as visible `U+XXXX` markers. */
export function revealHiddenChars(text: string): string {
  return text.replace(HIDDEN, (ch) => {
    const hex = (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    return `⟨U+${hex}⟩`;
  });
}

/** True for `https://github.com/...` URLs without credentials or a port. */
export function isGitHubUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      u.hostname === "github.com" &&
      u.username === "" &&
      u.password === "" &&
      u.port === ""
    );
  } catch {
    return false;
  }
}

/** Makes prose safe to post: no mentions, cross-repo refs, images, raw HTML or foreign links. */
export function neutralizeMarkdown(input: string): string {
  let t = revealHiddenChars(input);
  // Character references could spell a mention or a tag; `&` and `<` become literal text.
  t = t.replace(/&(?=#|[A-Za-z0-9]+;)/g, "&amp;");
  // Raw HTML (tags, comments, autolinks in angle brackets) becomes literal text.
  t = t.replace(/</g, "&lt;");
  // Images never load; the alt text stays.
  t = t.replace(
    /!\[([^\]]*)\]\([^)]*\)/g,
    (_m, alt: string) => `[image removed${alt ? `: ${alt}` : ""}]`,
  );
  // Inline links survive only when they point at github.com.
  t = t.replace(/\[([^\]]*)\]\(([^)]*)\)/g, (m, text: string, target: string) =>
    isGitHubUrl(target.trim().split(/\s/, 1)[0] ?? "") ? m : `${text} ${LINK_REMOVED}`,
  );
  // Reference-style definitions and remaining image markers.
  t = t.replace(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S+.*$/gm, LINK_REMOVED);
  t = t.replace(/!(?=\[)/g, "");
  // Bare URLs (GitHub autolinks http, https and www).
  t = t.replace(/\b(?:https?:\/\/|www\.)[^\s<>()[\]]+/gi, (m) =>
    isGitHubUrl(m) ? m : LINK_REMOVED,
  );
  // Mentions (users and teams) and `owner/repo@sha` references.
  // `_` counts as a boundary: `_@name_` is emphasis around a mention.
  t = t.replace(/(^|[^A-Za-z0-9])@(?=[A-Za-z0-9])/g, `$1${FULLWIDTH_AT}`);
  t = t.replace(/([\w.-]{1,100}\/[\w.-]{1,100})@(?=[0-9a-f]{7,40}\b)/gi, `$1${FULLWIDTH_AT}`);
  // Cross-repository issue and PR references.
  t = t.replace(/([\w.-]{1,100}\/[\w.-]{1,100})#(?=\d)/g, `$1${FULLWIDTH_HASH}`);
  // A model-written suggestion fence would be applied by GitHub as a code change.
  t = t.replace(/(`{3,}|~{3,})([ \t]*)suggestion/gi, "$1$2(suggestion)");
  return t;
}

/** Reveal markers the tool layer adds to displayed code. */
const MARKER = /⟨U\+[0-9A-F]{4,6}⟩/g;

/** Cleans suggestion code, or returns null when it must not be posted. */
export function cleanSuggestion(raw: string): string | null {
  if (raw.includes("[REDACTED]")) return null;
  const cleaned = raw
    .replace(/…\[line cut\]/g, "")
    .replace(MARKER, "")
    .replace(/<·(?=<)/g, "<")
    .replace(HIDDEN, "");
  if (cleaned.includes("[REDACTED]") || cleaned.trim() === "") return null;
  return cleaned;
}

/** A fence longer than any backtick run in `code` (at least 3). */
export function fenceFor(code: string): string {
  let longest = 0;
  for (const m of code.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

export function suggestionBlock(code: string): string {
  const fence = fenceFor(code);
  return `${fence}suggestion\n${code.replace(/\n$/, "")}\n${fence}`;
}
