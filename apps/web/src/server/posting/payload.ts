import {
  CreateReviewInput,
  GITHUB_LIMITS,
  buildDiffIndex,
  truncate,
  type ChangedFile,
  type ReviewComment,
  type ReviewResult,
} from "@prc/shared";
import {
  cleanSuggestion,
  couldEscapeFence,
  neutralizeInline,
  neutralizeMarkdown,
  revealHiddenChars,
  suggestionBlock,
} from "./neutralize";

const MARKER_PREFIX = "<!-- prc-run:";

/** Hidden marker placed in the review body; `findReviewByMarker` looks for it. */
export function runMarker(runId: string): string {
  return `${MARKER_PREFIX}${runId} -->`;
}

export interface BuildPayloadInput {
  runId: string;
  headSha: string;
  result: ReviewResult;
  /** Positions in `result.comments`. */
  selectedIdxs: readonly number[];
  files: readonly ChangedFile[];
}

export interface BuiltPayload {
  input: CreateReviewInput;
  /** Selected comments posted as line comments. */
  anchoredIdxs: number[];
  /** Selected comments that no longer anchor; they are folded into the review body. */
  foldedIdxs: number[];
}

const MAX_COMMENT_CHARS = 8000;

function lineComment(c: ReviewComment): string {
  const prose = (keepCode: boolean): string => {
    const title = neutralizeInline(c.title, { keepCode });
    const head = `**${c.severity.toUpperCase()} (${c.category}): ${title}**`;
    return `${head}\n\n${neutralizeMarkdown(c.body, { keepCode })}`;
  };
  const full = prose(true);
  const sug = c.suggestion === undefined ? null : cleanSuggestion(c.suggestion);
  const block = sug === null || couldEscapeFence(full, sug) ? "" : `\n\n${suggestionBlock(sug)}`;
  if (full.length + block.length <= MAX_COMMENT_CHARS) return full + block;
  // Too long with the suggestion: keep the prose and drop the suggestion.
  if (full.length <= MAX_COMMENT_CHARS) return full;
  // A cut can remove a closing backtick and turn code into prose, so nothing is kept as code.
  return truncate(prose(false), MAX_COMMENT_CHARS);
}

function foldedLine(c: ReviewComment, keepCode: boolean): string {
  const raw = `${c.path}:${c.endLine !== undefined ? `${c.line}-${c.endLine}` : c.line}`;
  const where = (keepCode ? revealHiddenChars(raw) : neutralizeMarkdown(raw, { keepCode }))
    .replace(/`/g, "'")
    .replace(/\s+/g, " ");
  return `- \`${where}\` ${c.severity.toUpperCase()}: ${neutralizeInline(c.title, { keepCode })}`;
}

/**
 * Builds the single COMMENT review for the selected comments. Every comment is re-checked against
 * the diff of the reviewed head; one that no longer anchors is folded into the body instead.
 */
export function buildReviewPayload(args: BuildPayloadInput): BuiltPayload {
  const index = buildDiffIndex(args.files);
  const anchoredIdxs: number[] = [];
  const foldedIdxs: number[] = [];
  const comments: CreateReviewInput["comments"] = [];
  const folded: ReviewComment[] = [];
  for (const idx of [...new Set(args.selectedIdxs)].sort((a, b) => a - b)) {
    const c = args.result.comments[idx];
    if (c === undefined) continue;
    const end = c.endLine ?? c.line;
    if (!index.isRangeAnchorable(c.path, c.line, end)) {
      foldedIdxs.push(idx);
      folded.push(c);
      continue;
    }
    anchoredIdxs.push(idx);
    comments.push({
      path: c.path,
      line: end,
      side: "RIGHT",
      ...(end > c.line ? { startLine: c.line, startSide: "RIGHT" as const } : {}),
      body: lineComment(c),
    });
  }
  const text = (keepCode: boolean): string => {
    const parts = [`**PR Review Copilot** (risk ${args.result.riskScore}/100)`];
    parts.push(neutralizeMarkdown(args.result.summary, { keepCode }));
    if (folded.length > 0) {
      const lines = folded.map((c) => foldedLine(c, keepCode)).join("\n");
      parts.push(`Findings that could not be anchored to the diff:\n${lines}`);
    }
    return parts.join("\n\n");
  };
  const marker = runMarker(args.runId);
  const max = GITHUB_LIMITS.reviewBody - marker.length - 2;
  const full = text(true);
  // As in `lineComment`: text that has to be cut is treated as prose throughout.
  const body = `${full.length <= max ? full : truncate(text(false), max)}\n\n${marker}`;
  const input = CreateReviewInput.parse({
    commitId: args.headSha,
    event: "COMMENT",
    body,
    comments,
  });
  return { input, anchoredIdxs, foldedIdxs };
}
