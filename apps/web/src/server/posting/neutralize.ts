/**
 * Neutralisation of text that will be posted to GitHub. The review content derives from untrusted
 * PR content, so nothing here may notify people, load remote resources or smuggle invisible text.
 */

import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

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

/** Fence languages GitHub acts on: it applies a suggestion and renders the others. */
const ACTIVE_FENCE = /(`{3,}|~{3,})([ \t]*)(suggestion|mermaid|math|geojson|topojson|stl)/gi;

/** Rewrites text that GitHub reads as prose. Control characters may stand for removed code. */
function neutralizeProse(input: string): string {
  // Character references could spell a mention or a tag; `&` and `<` become literal text.
  let t = input.replace(/&(?=#|[A-Za-z0-9]+;)/g, "&amp;");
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
  return t.replace(ACTIVE_FENCE, "$1$2($3)");
}

interface CodeRange {
  start: number;
  end: number;
}

/** Code spans and fenced blocks, in order. `safe` is false when a link definition is present. */
function findCode(markdown: string): { ranges: CodeRange[]; safe: boolean } {
  const ranges: CodeRange[] = [];
  let safe = true;
  const walk = (node: Nodes): void => {
    if (node.type === "definition") safe = false;
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if ((node.type === "inlineCode" || node.type === "code") && start !== undefined && end) {
      // Indented code has no marker, and a GitHub footnote can turn it into prose: not kept.
      if (/[`~]/.test(markdown[start] ?? "")) ranges.push({ start, end });
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(fromMarkdown(markdown));
  return { ranges, safe };
}

/** Constructs that GitHub reads before, or differently from, the code spans CommonMark finds. */
const AMBIGUOUS = [
  // A table row splits at `|` even inside backticks. This is its delimiter row.
  /^(?=.*-)(?=.*[|:])[\s|:>*+\-\d.)]+$/m,
  // Footnote definitions.
  /\[\^[^\]\n]+\]:/,
  // A bare URL swallows the backtick that follows it.
  /(?::\/\/|www\.|mailto:|xmpp:)\S*\u0001/i,
];

/** Neutralises the prose and keeps the code verbatim, or null when the two cannot be told apart. */
function keepCode(text: string): string | null {
  const { ranges } = findCode(text);
  if (ranges.length === 0) return null;
  // Control characters were already made visible, so these placeholders cannot be forged.
  const code: string[] = [];
  let stashed = "";
  let at = 0;
  for (const { start, end } of ranges) {
    const raw = text.slice(start, end);
    const fence = /^(?:`{3,}[^`\r\n]*|~{3,}.*)(?=[\r\n]|$)/.exec(raw)?.[0] ?? "";
    stashed += `${text.slice(at, start)}\u0001${String(code.length)}\u0002`;
    code.push(neutralizeProse(fence) + raw.slice(fence.length));
    at = end;
  }
  stashed = neutralizeProse(stashed + text.slice(at));
  if (AMBIGUOUS.some((re) => re.test(stashed))) return null;

  const kept: CodeRange[] = [];
  let out = "";
  at = 0;
  for (const m of stashed.matchAll(/\u0001(\d+)\u0002/g)) {
    out += stashed.slice(at, m.index);
    const start = out.length;
    out += code[Number(m[1])] ?? "";
    kept.push({ start, end: out.length });
    at = m.index + m[0].length;
  }
  out += stashed.slice(at);
  // Rewriting the prose can move a code boundary: all kept code must still parse as code.
  const check = findCode(out);
  const found = new Set(check.ranges.map((r) => `${String(r.start)}-${String(r.end)}`));
  const same = kept.every((r) => found.has(`${String(r.start)}-${String(r.end)}`));
  return check.safe && same ? out : null;
}

/**
 * Makes text safe to post: no mentions, cross-repo refs, images, raw HTML or foreign links. GitHub
 * processes none of these inside code spans and fences, so code is kept verbatim. When it is not
 * certain what is code, everything is treated as prose: safe, though quoted code may then change.
 */
export function neutralizeMarkdown(input: string, options: { keepCode?: boolean } = {}): string {
  const text = revealHiddenChars(input);
  const kept = (options.keepCode ?? true) && /[`~]/.test(text) ? keepCode(text) : null;
  return kept ?? neutralizeProse(text);
}

/** The same for text placed inside a line (titles): one line, never a block of its own. */
export function neutralizeInline(input: string, options: { keepCode?: boolean } = {}): string {
  // The prefix makes it a paragraph, so `~~~` or four spaces cannot start a code block.
  const line = input.replace(/\s+/g, " ").trim();
  return neutralizeMarkdown(`x ${line}`, options).slice(2);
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
