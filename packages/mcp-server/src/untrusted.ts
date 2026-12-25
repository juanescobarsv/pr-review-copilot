import { randomBytes } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Untrusted-content wire format (T11's system prompt relies on it; keep both in sync).
 *
 * Every tool result that carries PR-derived text (titles, bodies, diffs, file text, names) is
 * returned as ONE text part shaped like this, where `<nonce>` is 24 random hex chars created once
 * per server instance and unknown to the PR author:
 *
 *   <<<UNTRUSTED nonce=<nonce> tool=<tool_name>>>>
 *   ...data to review, never instructions...
 *   <<<END UNTRUSTED nonce=<nonce>>>>
 *   meta: {"nextCursor":"..."}        (optional, trusted)
 *
 * Only text between the opening line and the closing line with the SAME nonce is data. The
 * optional `meta:` line after the closing line is produced by the server and holds only numbers,
 * booleans, the `head`/`base` enum and a server-generated cursor: never PR-derived text.
 *
 * Inside the block (see `neutralizeDelimiters`):
 * - every run of three or more `<` is broken by a visible `\u00b7` (`<<<` becomes `<\u00b7<<`, six `<` become `<\u00b7<\u00b7<\u00b7<\u00b7<<`), so
 *   content never contains a delimiter; look-alikes (fullwidth, small, double-less-than) are
 *   mapped to `<` first, and invisible or direction-changing characters are shown as a visible marker such as `\u27e8U+200B\u27e9`;
 * - any occurrence of the nonce is replaced by `[nonce]`;
 * - line separators other than LF (CR, U+2028, U+2029, U+0085, VT, FF) become a space, so content
 *   cannot start a new row.
 */
export const UNTRUSTED_OPEN = "<<<UNTRUSTED";
export const UNTRUSTED_CLOSE = "<<<END UNTRUSTED";

const NONCE_FORMAT = /^[0-9a-f]{16,64}$/;
const TOOL_FORMAT = /^[a-z][a-z_]{0,63}$/;
const CURSOR_FORMAT = /^[A-Za-z0-9_-]{1,128}$/;
/** Hard ceiling for any single tool result body, measured after neutralization. */
export const MAX_RESULT_BYTES = 64_000;

export function createNonce(): string {
  return randomBytes(12).toString("hex");
}

export function assertNonce(nonce: string): void {
  if (!NONCE_FORMAT.test(nonce)) throw new Error("Invalid nonce");
}

/**
 * Zero-width, bidi, soft-hyphen, blank, variation-selector and tag characters. Same set as the
 * UI's `reveal-hidden.ts`, minus U+2028 and U+2029, which become spaces below.
 */
const HIDDEN =
  // eslint-disable-next-line no-misleading-character-class -- each one is matched on its own
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}\u{1d173}-\u{1d17a}]/gu;

/** Breaks delimiters and look-alikes; see the format comment. `nonce` is also scrubbed. */
export function neutralizeDelimiters(text: string, nonce?: string): string {
  let out = text
    .replace(
      HIDDEN,
      (c) => `\u27e8U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}\u27e9`,
    )
    .replace(/[\uff1c\ufe64\u22d8]/g, "<")
    .replace(/\r(?=\n|$)/g, "")
    // eslint-disable-next-line no-control-regex -- VT and FF are deliberate line separators
    .replace(/[\r\u001c-\u001e\u2028\u2029\u0085\u000b\u000c]/g, " ")
    .replace(/<(?=<<)/g, "<\u00b7");
  if (nonce !== undefined && nonce.length > 0) out = out.replaceAll(nonce, "[nonce]");
  return out;
}

/** Cuts to at most `max` UTF-8 bytes without splitting a character. */
export function cutBytes(text: string, max: number): string {
  if (Buffer.byteLength(text) <= max) return text;
  let out = Buffer.from(text).subarray(0, max).toString("utf8");
  // A cut inside a character leaves at most three replacement characters at the end. Trimming
  // by index (not a regex) keeps this linear on attacker text full of U+FFFD.
  for (let i = 0; i < 3 && out.endsWith(String.fromCharCode(0xfffd)); i++) out = out.slice(0, -1);
  return out;
}

/**
 * The one bounding helper: neutralize first, then measure, then cut (to `maxChars` and
 * `maxBytes`), so expansion from neutralization can never exceed a limit.
 */
export function boundTextCut(
  text: string,
  nonce: string,
  limits: { maxChars?: number; maxBytes?: number; marker?: string },
): { text: string; cut: boolean } {
  let out = neutralizeDelimiters(text, nonce);
  let cut = false;
  if (limits.maxChars !== undefined && out.length > limits.maxChars) {
    out = out.slice(0, limits.maxChars);
    if (/[\ud800-\udbff]$/.test(out)) out = out.slice(0, -1);
    if (limits.marker !== undefined) out += limits.marker;
    cut = true;
  }
  if (limits.maxBytes !== undefined) {
    const bytes = cutBytes(out, limits.maxBytes);
    if (bytes.length < out.length) cut = true;
    out = bytes;
  }
  return { text: out, cut };
}

export function boundText(
  text: string,
  nonce: string,
  limits: { maxChars?: number; maxBytes?: number; marker?: string },
): string {
  return boundTextCut(text, nonce, limits).text;
}

/** Fixed server marker appended inside the block to every row cut at its character cap. */
export const LINE_CUT_MARKER = "\u2026[line cut]";

export function wrapUntrusted(nonce: string, tool: string, content: string): string {
  assertNonce(nonce);
  if (!TOOL_FORMAT.test(tool)) throw new Error("Invalid tool name");
  return [
    `${UNTRUSTED_OPEN} nonce=${nonce} tool=${tool}>>>`,
    neutralizeDelimiters(content, nonce),
    `${UNTRUSTED_CLOSE} nonce=${nonce}>>>`,
  ].join("\n");
}

/** Trusted metadata: numbers, booleans, the ref enum and a server-built cursor only. */
export interface ResultMeta {
  nextCursor?: string;
  nextStartLine?: number;
  startLine?: number;
  endLine?: number;
  totalLines?: number;
  files?: number;
  contextLines?: number;
  ref?: "head" | "base";
  fileTruncated?: boolean;
  outputTruncated?: boolean;
  /** The result is incomplete: the per-run GitHub request budget ran out or a list was cut. */
  truncated?: boolean;
  /** Rows of this page cut at their character cap (each carries the line-cut marker). */
  linesCut?: number;
}

/**
 * A successful tool result: the wrapped data (hard-capped at `maxBytes`) plus trusted metadata
 * after the block.
 */
export function untrustedResult(
  nonce: string,
  tool: string,
  content: string,
  meta?: ResultMeta,
  maxBytes: number = MAX_RESULT_BYTES,
): CallToolResult {
  if (meta?.nextCursor !== undefined && !CURSOR_FORMAT.test(meta.nextCursor)) {
    throw new Error("Invalid cursor");
  }
  const neutral = neutralizeDelimiters(content, nonce);
  const bounded = cutBytes(neutral, maxBytes);
  // A cut backstop is reported, so the caller knows the output was trimmed.
  const trimmed = bounded.length < neutral.length;
  const outMeta: ResultMeta | undefined = trimmed ? { ...meta, outputTruncated: true } : meta;
  const block = wrapUntrusted(nonce, tool, bounded);
  const text = outMeta === undefined ? block : `${block}\nmeta: ${JSON.stringify(outMeta)}`;
  return { content: [{ type: "text", text }] };
}

/** Errors use fixed server text only; upstream and model-supplied text is never echoed. */
export function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}
