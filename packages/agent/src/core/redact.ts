import { parsePatch, type ChangedFile } from "@prc/shared";
import {
  MAX_LINE_CHARS,
  MAX_SECRET_VALUE_CHARS,
  MAX_SECRET_VALUES,
  MIN_SECRET_CHARS,
} from "./limits.js";

export const REDACTED = "[REDACTED]";
/** Appended by T09 to a cut line; duplicated from @prc/mcp-server (pinned by a test). */
export const LINE_CUT_MARKER = "…[line cut]";

/*
 * Every regex here is linear-time: no nested or overlapping unbounded quantifiers, and every
 * variable part is bounded. Callers cap input length before calling (see limits.ts).
 */
const PEM_BEGIN = String.raw`-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----`;
const PEM_SPAN = new RegExp(
  `${PEM_BEGIN}[\\s\\S]{0,8000}?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)`,
  "g",
);
/** A header whose block did not end within range: redact to the end of the field. */
const PEM_UNTERMINATED = new RegExp(`${PEM_BEGIN}[\\s\\S]*`, "g");

const TOKEN_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{10,400}/g,
  /\bsk-[A-Za-z0-9_-]{20,400}/g,
  /(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255})/g,
  /glpat-[A-Za-z0-9_-]{20,64}/g,
  /\bnpm_[A-Za-z0-9]{30,64}/g,
  /\bhf_[A-Za-z0-9]{30,64}/g,
  /\bSG\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{16,64}/g,
  /(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}/g,
  /AIza[0-9A-Za-z_-]{30,64}/g,
  /ya29\.[A-Za-z0-9_-]{20,512}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,200}/g,
  /xapp-[A-Za-z0-9-]{10,200}/g,
  /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,100}/g,
  /(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,64}/g,
  /whsec_[A-Za-z0-9]{16,64}/g,
  /eyJ[A-Za-z0-9_-]{10,512}\.[A-Za-z0-9_-]{10,512}\.[A-Za-z0-9_-]{10,512}/g,
];

/** Bearer/Basic credentials; a digit or `=` is required so prose like "Basic authentication" stays. */
const BEARER =
  /\b(Bearer|Basic)([ \t]{1,4})(?=[A-Za-z0-9._~+/=-]{0,511}[0-9=])[A-Za-z0-9._~+/=-]{16,512}/g;
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{1,15}:\/\/)[^\s:@/]{1,64}:[^\s@/]{1,128}@/g;
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s:@/]{1,64}:([^\s@/]{1,128})@/g;

/** Key-like name, operator, optional string prefix (b"..."), then a quoted literal value. */
const ASSIGNMENT_SRC = String.raw`(?<![A-Za-z0-9_.$-])([A-Za-z_][A-Za-z0-9_.-]{0,63})(["']?[ \t]{0,8}(?::=|=>|[:=])[ \t]{0,8}[A-Za-z]{0,2})(["'\`])((?:(?!\3)[^\n]){${String(MIN_SECRET_CHARS)},${String(MAX_SECRET_VALUE_CHARS)}})\3`;

/** Unquoted `KEY=value`, `export KEY=value` and YAML `key: value` at the start of a line (harvest only). */
const UNQUOTED =
  /^[ \t-]{0,64}(?:export[ \t]{1,4})?([A-Za-z_][A-Za-z0-9_.-]{0,63})[ \t]{0,8}[:=][ \t]{0,8}([^\s"'`#;,()[\]{}$]{8,200})[ \t]*(?:#.*)?$/;

const KEY_WORDS = new Set([
  "password",
  "passwd",
  "pwd",
  "pass",
  "passphrase",
  "secret",
  "secrets",
  "token",
  "tokens",
  "credential",
  "credentials",
  "apikey",
  "authorization",
  "auth",
  "bearer",
]);
const KEY_PREFIXES = new Set([
  "api",
  "secret",
  "private",
  "access",
  "encryption",
  "signing",
  "auth",
  "master",
  "client",
  "session",
  "app",
  "license",
  "ssh",
  "hmac",
  "jwt",
  "webhook",
]);
const COOKIE_PREFIXES = new Set(["session", "auth", "remember", "csrf"]);
/** A name ending in one of these describes a credential, it is not one (`tokenUrl`, `authHeader`). */
const NON_KEY_LAST = new Set([
  "url",
  "uri",
  "name",
  "header",
  "headers",
  "type",
  "field",
  "label",
  "path",
  "id",
  "mode",
  "kind",
]);

/** Splits snake, kebab, dotted and camelCase names into lowercase segments (trailing digits dropped). */
function nameSegments(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[ _.-]+/)
    .map((s) => s.replace(/\d+$/, ""))
    .filter((s) => s.length > 0);
}

/** True when a name's segments look like a credential (`authorId`, `tokenize`, `tokenUrl` are not). */
export function isKeyName(name: string): boolean {
  const seg = nameSegments(name);
  const last = seg[seg.length - 1];
  if (last !== undefined && NON_KEY_LAST.has(last)) return false;
  return seg.some((s, i) => {
    if (KEY_WORDS.has(s)) return true;
    const prev = seg[i - 1] ?? "";
    if (s === "key") return KEY_PREFIXES.has(prev);
    return s === "cookie" && COOKIE_PREFIXES.has(prev);
  });
}

const PLACEHOLDER =
  /^(?:<[^>]{0,100}>|\$\{[^}]{0,100}\}|\{\{[^}]{0,100}\}\}|process\.env\b.*|your[_ -].*|x{4,}|\*{4,}|changeme|example|null|undefined|true|false|\[REDACTED\])$/i;
/** Plain-English shape: letters, digits, spaces and sentence punctuation only. */
const PROSE = /^[A-Za-z][A-Za-z0-9 ,.'!?-]*$/;
/** Lowercase words joined by separators (`same-origin`, `required`, `prod/db-credentials`). */
const WORDS = /^[a-z][a-z/_.-]*$/;
const IDENT_LETTERS = /^[A-Za-z_]+$/;
const MEMBER_CHAIN = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/;

/** A quoted literal worth treating as a secret: bounded, not a placeholder, not words or prose. */
function isSecretLike(value: string): boolean {
  if (value.length < MIN_SECRET_CHARS || value.length > MAX_SECRET_VALUE_CHARS) return false;
  if (value.includes("${") || PLACEHOLDER.test(value)) return false;
  if (/\s/.test(value)) return !PROSE.test(value);
  return !WORDS.test(value);
}

/** An unquoted value: token-shaped, not an identifier, call or member chain. */
function isUnquotedSecret(value: string): boolean {
  if (!isSecretLike(value)) return false;
  if (IDENT_LETTERS.test(value) || MEMBER_CHAIN.test(value)) return false;
  return /[0-9+/=_-]/.test(value);
}

/** Deduped, bounded list of usable exact values (min length, no empties, capped count). */
export function normalizeSecretValues(values: readonly string[]): string[] {
  const set = new Set<string>();
  for (const v of values) {
    if (v.length >= MIN_SECRET_CHARS && v.length <= MAX_SECRET_VALUE_CHARS) set.add(v);
  }
  return [...set].sort((a, b) => b.length - a.length).slice(0, MAX_SECRET_VALUES);
}

function harvestPemChunks(text: string, found: string[]): void {
  for (const chunk of text.split("\\n")) {
    const c = chunk.trim();
    if (c.length < MIN_SECRET_CHARS || c.includes("-----")) continue;
    if (c.length <= MAX_SECRET_VALUE_CHARS) found.push(c);
    else for (let i = 0; i < c.length; i += 64) found.push(c.slice(i, i + 64));
  }
}

/**
 * Harvests secret values from ADDED diff lines (the first MAX_LINE_CHARS of each, which is all
 * the model is shown): quoted literals and unquoted `KEY=value` / YAML values for key-like
 * names, URL passwords, provider token shapes, and PEM key bodies (multi-line or one-line JSON).
 * Values equal to a changed file path are dropped: paths are public and anchor comments.
 */
export function collectSecretValues(files: readonly ChangedFile[]): string[] {
  const found: string[] = [];
  const paths = new Set<string>();
  for (const f of files) {
    paths.add(f.filename);
    if (f.previousFilename !== undefined) paths.add(f.previousFilename);
  }
  for (const f of files) {
    if (f.patch === undefined) continue;
    let inPem = false;
    for (const h of parsePatch(f.patch)) {
      for (const l of h.lines) {
        if (l.type !== "add") {
          inPem = false;
          continue;
        }
        const text = l.text.length > MAX_LINE_CHARS ? l.text.slice(0, MAX_LINE_CHARS) : l.text;
        if (inPem) {
          if (text.includes("-----END ")) inPem = false;
          else if (text.trim().length >= MIN_SECRET_CHARS) found.push(text.trim().slice(0, 200));
          continue;
        }
        if (new RegExp(PEM_BEGIN).test(text)) {
          if (text.includes("\\n")) harvestPemChunks(text, found);
          else inPem = true;
          continue;
        }
        for (const m of text.matchAll(new RegExp(ASSIGNMENT_SRC, "g"))) {
          const [, name = "", , , value = ""] = m;
          if (isKeyName(name) && isSecretLike(value)) found.push(value);
        }
        const bare = UNQUOTED.exec(text);
        if (bare?.[1] !== undefined && bare[2] !== undefined) {
          if (isKeyName(bare[1]) && isUnquotedSecret(bare[2])) found.push(bare[2]);
        }
        for (const m of text.matchAll(URL_PASSWORD)) if (m[1] !== undefined) found.push(m[1]);
        for (const p of TOKEN_PATTERNS) {
          for (const m of text.matchAll(p)) found.push(m[0]);
        }
      }
    }
  }
  return normalizeSecretValues(found.filter((v) => !paths.has(v)));
}

/**
 * Removes secret-looking values: PEM spans, provider tokens, Bearer/Basic credentials, URL
 * credentials, quoted literal values of key-like assignments, then the exact values from the diff.
 */
export function redactSecrets(text: string, secretValues: readonly string[]): string {
  let out = text.replace(PEM_SPAN, REDACTED).replace(PEM_UNTERMINATED, REDACTED);
  for (const p of TOKEN_PATTERNS) out = out.replace(p, REDACTED);
  out = out.replace(BEARER, `$1$2${REDACTED}`).replace(URL_CREDENTIALS, `$1${REDACTED}@`);
  out = out.replace(
    new RegExp(ASSIGNMENT_SRC, "g"),
    (whole: string, name: string, op: string, quote: string, value: string) =>
      isKeyName(name) && isSecretLike(value) ? `${name}${op}${quote}${REDACTED}${quote}` : whole,
  );
  for (const v of normalizeSecretValues(secretValues)) out = out.split(v).join(REDACTED);
  return out;
}

/** Same set as T14's revealHidden, plus C0/C1 controls (NUL, ESC, ...). */
function isHiddenCodePoint(cp: number): boolean {
  return (
    cp <= 0x08 ||
    cp === 0x0b ||
    cp === 0x0c ||
    (cp >= 0x0e && cp <= 0x1f) ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0xad ||
    cp === 0x34f ||
    cp === 0x61c ||
    cp === 0x115f ||
    cp === 0x1160 ||
    cp === 0x17b4 ||
    cp === 0x17b5 ||
    cp === 0x180e ||
    (cp >= 0x200b && cp <= 0x200f) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0x2800 ||
    cp === 0x3164 ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    cp === 0xfeff ||
    cp === 0xffa0 ||
    (cp >= 0xe0000 && cp <= 0xe007f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef) ||
    (cp >= 0x1d173 && cp <= 0x1d17a)
  );
}

/** Shows hidden characters (bidi, zero-width, NUL, ESC, tags, ...) as visible `⟨U+XXXX⟩` markers. */
export function revealHidden(text: string): string {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    out += isHiddenCodePoint(cp) ? `⟨U+${cp.toString(16).toUpperCase().padStart(4, "0")}⟩` : ch;
  }
  return out;
}

/** Removes hidden characters entirely. */
export function stripHidden(text: string): string {
  let out = "";
  for (const ch of text) {
    if (!isHiddenCodePoint(ch.codePointAt(0) ?? 0)) out += ch;
  }
  return out;
}

const MARKER = /⟨U\+[0-9A-F]{4,6}⟩/g;

/**
 * Makes a suggestion committable: removes hidden characters, our own `⟨U+XXXX⟩` markers and
 * T09's neutralization artifacts (a `·` after each `<` that precedes another `<`: `<<<` is shown
 * as `<·<<`; the line-cut mark). Run it BEFORE redaction: removal can join split halves.
 */
export function cleanSuggestion(text: string): string {
  return stripHidden(text)
    .replace(MARKER, "")
    .replace(/<·(?=<)/g, "<")
    .replaceAll(LINE_CUT_MARKER, "");
}

function decodeNumericEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|shy|zwj|zwnj);/g,
    (_whole: string, dec?: string, hex?: string) => {
      const cp = dec !== undefined ? Number(dec) : hex !== undefined ? parseInt(hex, 16) : -1;
      return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    },
  );
}

/**
 * The view an attacker could use to split a secret: entities decoded, hidden characters, our
 * markers, T09's artifacts, comments, tags (also across lines), emphasis, backslashes and empty
 * links removed. Used only to DETECT splits; the text itself is never rewritten with it.
 */
function normalizedView(text: string): string {
  return stripHidden(decodeNumericEntities(text))
    .replace(MARKER, "")
    .replaceAll(LINE_CUT_MARKER, "")
    .replace(/<·(?=<)/g, "<")
    .replace(/<!--[\s\S]{0,500}?-->/g, "")
    .replace(/<[^<>]{0,200}>/g, "")
    .replace(/\[\]\([^)\n]{0,200}\)/g, "")
    .replace(/[*\\]/g, "");
}

/** True when redaction would still change the text once the normalizing removals are applied. */
export function hasEvasiveSecret(redacted: string, secretValues: readonly string[]): boolean {
  const n = normalizedView(redacted);
  return redactSecrets(n, secretValues) !== n;
}
