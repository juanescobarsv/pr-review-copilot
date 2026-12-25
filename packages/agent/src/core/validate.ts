import {
  ReviewResult,
  stripPathPrefix,
  type DiffIndex,
  type ReviewComment,
  type Severity,
} from "@prc/shared";
import {
  CRITICAL_MIN_RISK,
  FIELD_CAP_CHARS,
  FOLDED_NOTE_CHARS,
  FOLDED_PATH_CHARS,
  MAX_COMMENT_BODY_CHARS,
  MAX_COMMENTS,
  MAX_RAW_CHARS,
  MAX_SUGGESTION_CHARS,
  MAX_SUMMARY_CHARS,
  MAX_TITLE_CHARS,
  truncate,
} from "./limits.js";
import {
  cleanSuggestion,
  hasEvasiveSecret,
  normalizeSecretValues,
  redactSecrets,
  revealHidden,
} from "./redact.js";

export interface ValidateOptions {
  /** Secret values from the diff: pass `collectSecretValues(files)`. Never echoed. */
  secretValues: readonly string[];
}

export interface ValidationStats {
  /** Comments moved into the summary (not anchorable, beyond the cap, or withheld). */
  folded: number;
  /** Comments merged into another. */
  merged: number;
}

export type ValidationOutcome =
  { ok: true; result: ReviewResult; stats: ValidationStats } | { ok: false; issues: string[] };

const SEVERITY_RANK: Record<Severity, number> = { critical: 3, major: 2, minor: 1, info: 0 };
/** Path cap in stored comments (matches `RepoPath`); the folded note uses a shorter one. */
const PATH_CAP = 1024;
const OPTIONAL_KEYS = ["endLine", "suggestion", "confidence"] as const;
const WITHHELD = "withheld: contained a secret value";

type Parsed = { ok: true; value: unknown } | { ok: false; issue: string };

/** Parses the model's JSON (object, string or a fenced block) with string scans only. */
function parseRaw(raw: unknown): Parsed {
  if (typeof raw !== "string") {
    try {
      if (JSON.stringify(raw).length > MAX_RAW_CHARS)
        return { ok: false, issue: "Output is too large." };
    } catch {
      return { ok: false, issue: "Output is not valid JSON." };
    }
    return { ok: true, value: raw };
  }
  if (raw.length > MAX_RAW_CHARS) return { ok: false, issue: "Output is too large." };
  let body = raw.trim();
  if (body.startsWith("```")) {
    const start = body.indexOf("\n");
    const end = body.lastIndexOf("```");
    if (start === -1 || end <= start) return { ok: false, issue: "Output is not valid JSON." };
    body = body.slice(start + 1, end);
  }
  try {
    return { ok: true, value: JSON.parse(body) };
  } catch {
    return { ok: false, issue: "Output is not valid JSON." };
  }
}

interface Cleaned {
  text: string;
  /** A secret only visible after removing tags, hidden characters or markers. */
  withheld: boolean;
  /** Redaction altered the text. */
  redacted: boolean;
}

/**
 * Cap, (suggestions: remove hidden characters and T09 artifacts FIRST, since removal can join
 * split halves), redact, detect split secrets, then reveal hidden characters in text fields.
 */
function cleanField(
  text: string,
  secrets: readonly string[],
  kind: "text" | "suggestion",
): Cleaned {
  const capped = text.length > FIELD_CAP_CHARS ? text.slice(0, FIELD_CAP_CHARS) : text;
  const source = kind === "suggestion" ? cleanSuggestion(capped) : capped;
  const redacted = redactSecrets(source, secrets);
  return {
    text: kind === "suggestion" ? redacted : revealHidden(redacted),
    withheld: hasEvasiveSecret(redacted, secrets),
    redacted: redacted !== source,
  };
}

interface Preprocessed {
  value: unknown;
  /** Indexes of comments with a field that hid a secret (split by tags or hidden characters). */
  withheld: Set<number>;
  summaryWithheld: boolean;
}

/** Cleans every string field BEFORE clamping, so truncation can never leave a secret prefix. */
function preprocess(
  value: unknown,
  secrets: readonly string[],
  diffIndex: DiffIndex,
): Preprocessed {
  const withheld = new Set<number>();
  if (typeof value !== "object" || value === null)
    return { value, withheld, summaryWithheld: false };
  const v = value as Record<string, unknown>;
  let summaryWithheld = false;
  let summary = v.summary;
  if (typeof summary === "string") {
    const c = cleanField(summary, secrets, "text");
    summaryWithheld = c.withheld;
    summary = c.withheld
      ? "Summary withheld: it contained a secret value."
      : truncate(c.text, MAX_SUMMARY_CHARS);
  }
  const comments = Array.isArray(v.comments)
    ? v.comments.map((c: unknown, i: number) => {
        if (typeof c !== "object" || c === null) return c;
        const o = { ...(c as Record<string, unknown>) };
        // Harmless slips that would otherwise cost the repair turn or the inline position.
        for (const key of OPTIONAL_KEYS) if (o[key] === null) Reflect.deleteProperty(o, key);
        if (typeof o.path === "string") o.path = stripPathPrefix(o.path) || o.path;
        const text = (key: string, max: number, kind: "text" | "suggestion" = "text"): void => {
          const f = o[key];
          if (typeof f !== "string") return;
          const r = cleanField(f, secrets, kind);
          if (r.withheld) withheld.add(i);
          // A redacted suggestion would commit a literal placeholder: drop it, keep the comment.
          if (kind === "suggestion" && r.redacted) Reflect.deleteProperty(o, key);
          else o[key] = truncate(r.text, max);
        };
        // A path that anchors in the diff is public: never redact it (that would un-anchor it).
        const publicPath =
          typeof o.path === "string" &&
          typeof o.line === "number" &&
          o.path.length <= PATH_CAP &&
          diffIndex.isAnchorable(o.path, o.line);
        if (!publicPath) text("path", PATH_CAP);
        text("title", MAX_TITLE_CHARS);
        text("body", 4000);
        text("suggestion", MAX_SUGGESTION_CHARS, "suggestion");
        return o;
      })
    : v.comments;
  return { value: { ...v, summary, comments }, withheld, summaryWithheld };
}

const endOf = (c: ReviewComment): number => c.endLine ?? c.line;

/** Titles compared by their words only: case, punctuation and backticks do not matter. */
const titleKey = (c: ReviewComment): string =>
  c.title
    .toLowerCase()
    .match(/[\p{L}\p{N}_]+/gu)
    ?.join(" ") ?? c.title;

/** Joins two reports of one defect, or returns null when the joined text would be cut. */
function mergeInto(a: ReviewComment, b: ReviewComment): ReviewComment | null {
  const [hi, lo] = SEVERITY_RANK[b.severity] > SEVERITY_RANK[a.severity] ? [b, a] : [a, b];
  const body = hi.body.includes(lo.body) ? hi.body : `${hi.body}\n\n${lo.body}`;
  if (body.length > MAX_COMMENT_BODY_CHARS) return null;
  const line = Math.min(a.line, b.line);
  const end = Math.max(endOf(a), endOf(b));
  const merged: ReviewComment = { ...hi, line, body };
  if (end > line) merged.endLine = end;
  else delete merged.endLine;
  // A suggestion replaces exactly the lines it was written for: drop it when the range grew.
  if (line !== hi.line || end !== endOf(hi)) delete merged.suggestion;
  return merged;
}

/**
 * Merges repeats of one defect: same path, category and title, overlapping lines. Overlap alone is
 * not enough: two different defects often share lines, and merging them would lose one.
 */
function mergeDuplicates(comments: ReviewComment[]): { kept: ReviewComment[]; merged: number } {
  const kept: ReviewComment[] = [];
  let merged = 0;
  for (const c of comments) {
    let cur = c;
    for (let i = 0; i < kept.length;) {
      const k = kept[i];
      const joined =
        k &&
        k.path === cur.path &&
        k.category === cur.category &&
        titleKey(k) === titleKey(cur) &&
        k.line <= endOf(cur) &&
        cur.line <= endOf(k)
          ? mergeInto(k, cur)
          : null;
      if (joined) {
        cur = joined;
        kept.splice(i, 1);
        merged++;
      } else i++;
    }
    kept.push(cur);
  }
  return { kept, merged };
}

const oneLine = (s: string, max: number): string => truncate(s.replace(/\s+/g, " ").trim(), max);

function describe(c: ReviewComment, withheld: boolean): string {
  const where = `${oneLine(c.path, FOLDED_PATH_CHARS)}:${String(c.line)}`;
  return `- [${c.severity}] ${where} ${withheld ? `(${WITHHELD})` : oneLine(c.title, 80)}`;
}

/** The folded list, bounded so it can never displace the model's summary. */
function foldedNote(entries: string[]): string {
  const unique = [...new Set(entries)];
  const head = `\n\nFindings not posted inline (${String(unique.length)}):`;
  let note = head;
  let shown = 0;
  for (const e of unique) {
    const next = `${note}\n${e}`;
    if (next.length > FOLDED_NOTE_CHARS - 24) break;
    note = next;
    shown++;
  }
  if (shown < unique.length) note += `\n- ...and ${String(unique.length - shown)} more`;
  return note;
}

/**
 * Turns raw model output (object or JSON string) into a safe `ReviewResult`, or a typed failure.
 * Order: size cap, parse, clean every field (redact, then reveal or strip hidden characters),
 * Zod parse, anchor (fold the rest), merge duplicates, cap, critical risk floor, sort.
 * Markdown and code are NOT rewritten here: rendering (T14) and posting (T24) own that boundary.
 */
export function validateReview(
  raw: unknown,
  diffIndex: DiffIndex,
  options: ValidateOptions,
): ValidationOutcome {
  const secrets = normalizeSecretValues(
    (options as Partial<ValidateOptions> | undefined)?.secretValues ?? [],
  );
  const parsedRaw = parseRaw(raw);
  if (!parsedRaw.ok) return { ok: false, issues: [parsedRaw.issue] };
  const pre = preprocess(parsedRaw.value, secrets, diffIndex);
  const parsed = ReviewResult.safeParse(pre.value);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  }

  const anchored: ReviewComment[] = [];
  const folded: string[] = [];
  const foldedSeverities: Severity[] = [];
  parsed.data.comments.forEach((c, i) => {
    const out: ReviewComment = {
      ...c,
      title: oneLine(c.title, MAX_TITLE_CHARS) || "Finding",
      body: truncate(c.body, MAX_COMMENT_BODY_CHARS),
    };
    if (pre.withheld.has(i)) {
      folded.push(describe(out, true));
      foldedSeverities.push(out.severity);
      return;
    }
    const ok =
      out.endLine === undefined
        ? diffIndex.isAnchorable(out.path, out.line)
        : diffIndex.isRangeAnchorable(out.path, out.line, out.endLine);
    if (ok) anchored.push(out);
    else {
      folded.push(describe(out, false));
      foldedSeverities.push(out.severity);
    }
  });

  const { kept, merged } = mergeDuplicates(anchored);
  kept.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      a.path.localeCompare(b.path) ||
      a.line - b.line,
  );
  const comments = kept.slice(0, MAX_COMMENTS);
  for (const c of kept.slice(MAX_COMMENTS)) {
    folded.push(describe(c, false));
    foldedSeverities.push(c.severity);
  }

  let summary = parsed.data.summary;
  if (folded.length > 0) {
    const note = foldedNote(folded);
    summary = truncate(summary, MAX_SUMMARY_CHARS - note.length) + note;
  }
  summary = truncate(summary, MAX_SUMMARY_CHARS);

  const hasCritical = [...comments.map((c) => c.severity), ...foldedSeverities].includes(
    "critical",
  );
  const riskScore = hasCritical
    ? Math.max(parsed.data.riskScore, CRITICAL_MIN_RISK)
    : parsed.data.riskScore;

  const result = ReviewResult.safeParse({ summary, riskScore, comments });
  if (!result.success) return { ok: false, issues: ["Output could not be normalized."] };
  return { ok: true, result: result.data, stats: { folded: new Set(folded).size, merged } };
}
