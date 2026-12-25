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
      u.port === "" &&
      // Markdown drops a backslash before punctuation, which can change the host.
      !raw.includes("\\")
    );
  } catch {
    return false;
  }
}

/** Fence languages GitHub acts on: it applies a suggestion and renders the others. */
const ACTIVE_FENCE = /(`{3,}|~{3,})([ \t]*)(suggestion|mermaid|math|geojson|topojson|stl)/gi;

/** The target of a link without its title. Only ASCII white space ends it, as in Markdown. */
const firstWord = (target: string): string =>
  target.replace(/^[ \t\r\n]+/, "").split(/[ \t\r\n]/, 1)[0] ?? "";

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
    isGitHubUrl(firstWord(target)) ? m : `${text} ${LINK_REMOVED}`,
  );
  // Reference-style definitions and remaining image markers.
  t = t.replace(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S+.*$/gm, LINK_REMOVED);
  t = t.replace(/!(?=\[)/g, "");
  // Bare URLs (GitHub autolinks http, https, ftp and www).
  t = t.replace(
    /(?:(?:https?|ftp):\/\/|(?<![A-Za-z0-9])www\.)[^ \t\r\n<>()[\]]*/gi,
    (m, at: number, all: string) => {
      // The host must be complete: GitHub reads on past the brackets that end this match.
      const whole =
        /^https:\/\/github\.com\//i.test(m) ||
        (/^https:\/\/github\.com$/i.test(m) &&
          /^\)?(?:[ \t\r\n]|$)/.test(all.slice(at + m.length)));
      // A second URL inside the match can become a link of its own.
      const single = !/\/\/|www\./i.test(m.slice(8));
      return isGitHubUrl(m) && whole && single ? m : LINK_REMOVED;
    },
  );
  t = t.replace(/(?:xmpp|mailto):[^ \t\r\n<>()[\]]*/gi, LINK_REMOVED);
  // Whatever is left of a link or definition the rules above missed: nested brackets, a definition
  // in a list or with its target on the next line, or brackets that the rewrite itself added.
  t = t.replace(/\]\((?=([^)]*))/g, (m, target: string) =>
    isGitHubUrl(firstWord(target)) ? m : "] (",
  );
  t = t.replace(/\]:/g, "]\\:");
  // Mentions (users and teams) and `owner/repo@sha` references.
  // `_` counts as a boundary: `_@name_` is emphasis around a mention.
  t = t.replace(/(^|[^A-Za-z0-9])@(?=[A-Za-z0-9])/g, `$1${FULLWIDTH_AT}`);
  t = t.replace(/([\w.-]{1,100}\/[\w.-]{1,100})@(?=[0-9a-f]{7,40}\b)/gi, `$1${FULLWIDTH_AT}`);
  // Cross-repository issue and PR references.
  t = t.replace(/([\w.-]{1,100}\/[\w.-]{1,100})#(?=\d)/g, `$1${FULLWIDTH_HASH}`);
  // A model-written suggestion fence would be applied by GitHub as a code change.
  return t.replace(ACTIVE_FENCE, "$1$2($3)");
}

/** Text split into code, which is kept verbatim, and prose, which is rewritten. */
interface Part {
  code: boolean;
  text: string;
}

const FENCE_OPEN = /^(`{3,10})([A-Za-z0-9+#.-]{0,20})$/;
const BLANK = /^ *$/;
/** Quotes, nested lists and indented lines: anything deeper than one list marker. */
const NESTED = /^(?: {4}| {0,3}>| *(?:[-*+]|\d{1,9}[.)]) *(?:[-*+>]|\d{1,9}[.)])(?: |$))/;
/** Could be the delimiter row of a table, whose cells split code spans at `|`. */
const DELIMITER_ROW = /^[ |:>*+\-\d.)]*-[ |:>*+\-\d.)]*$/;
/** A URL, link target, math or escape that would consume the backtick after it. */
const EATS_BACKTICK = /(?:(?::\/\/|www\.|mailto:|xmpp:)[^ \t\r\n]*|\\)$/i;
/** Prose in which GitHub may read a backtick as something other than a code delimiter. */
const UNCLEAR_PROSE = /\]\(|\$|~~~/;

/**
 * Splits text into code and prose only when that needs no Markdown parser, and returns null for
 * everything else. Code is either a fence at the left margin between blank lines, or a span of one
 * or two backticks that opens and closes on one line, with no other backtick left on that line. So
 * no block rule can change which backticks pair up.
 */
function splitCode(text: string): Part[] | null {
  // Footnotes and link definitions can swallow lines; tabs and lone CRs change what a line is.
  if (/[\t\r]|\[\^|\]:/.test(text)) return null;
  const parts: Part[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const newline = i < lines.length - 1 ? "\n" : "";
    const open = FENCE_OPEN.exec(line);
    if (open) {
      const mark = open[1] ?? "";
      if (new RegExp(ACTIVE_FENCE.source, "i").test(line)) return null;
      if (i > 0 && !BLANK.test(lines[i - 1] ?? "")) return null;
      let end = i + 1;
      while (end < lines.length && !/^\s*(?:`{3}|~{3})/.test(lines[end] ?? "")) end++;
      if (lines[end] !== mark || !BLANK.test(lines[end + 1] ?? "")) return null;
      parts.push({ code: true, text: lines.slice(i, end + 1).join("\n") });
      parts.push({ code: false, text: end < lines.length - 1 ? "\n" : "" });
      i = end;
      continue;
    }
    if (NESTED.test(line) || DELIMITER_ROW.test(line)) return null;
    // Even positions hold text, odd positions hold runs of backticks.
    const pieces = line.split(/(`+)/);
    let k = 0;
    while (k < pieces.length - 1) {
      const prose = pieces[k] ?? "";
      const mark = pieces[k + 1] ?? "";
      const close = pieces.indexOf(mark, k + 2);
      if (mark.length > 2 || close === -1 || EATS_BACKTICK.test(prose)) return null;
      parts.push({ code: false, text: prose });
      parts.push({ code: true, text: pieces.slice(k + 1, close + 1).join("") });
      k = close + 1;
    }
    parts.push({ code: false, text: (pieces[k] ?? "") + newline });
  }
  return parts.some((p) => !p.code && UNCLEAR_PROSE.test(p.text)) ? null : parts;
}

/** Neutralises the prose and keeps the code verbatim, or null when it is not certain what is code. */
function keepCode(text: string): string | null {
  const parts = splitCode(text);
  if (!parts) return null;
  const code = parts.filter((p) => p.code).map((p) => p.text);
  // Control characters were already made visible, so these placeholders cannot be forged.
  let n = 0;
  const stashed = parts.map((p) => (p.code ? `\u0001${String(n++)}\u0002` : p.text)).join("");
  const out = neutralizeProse(stashed).replace(
    /\u0001(\d+)\u0002/g,
    (_m, i: string) => code[Number(i)] ?? "",
  );
  // GitHub reads the result, not the input, so the result has to pass the same test.
  const after = splitCode(out)?.filter((p) => p.code);
  return after && JSON.stringify(after.map((p) => p.text)) === JSON.stringify(code) ? out : null;
}

/**
 * Makes text safe to post: no mentions, cross-repo refs, images, raw HTML or foreign links. GitHub
 * processes none of these inside code, so simple code spans and fences are kept verbatim. Any other
 * text is treated as prose throughout: safe, though quoted code may then change.
 */
export function neutralizeMarkdown(input: string, options: { keepCode?: boolean } = {}): string {
  const text = revealHiddenChars(input);
  const kept = (options.keepCode ?? true) && text.includes("`") ? keepCode(text) : null;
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

const FENCE_RUN = /`{3}|~{3}/;

/**
 * True when a fence left open in `prose` could be closed by a line of `code`, which would turn the
 * rest of the suggestion into live Markdown. A longer fence around the code does not prevent that.
 */
export function couldEscapeFence(prose: string, code: string): boolean {
  return FENCE_RUN.test(prose) && FENCE_RUN.test(code);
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
