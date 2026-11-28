import {
  CreateReviewInput,
  GITHUB_LIMITS,
  buildDiffIndex,
  truncate,
  type ChangedFile,
  type ReviewComment,
  type ReviewResult,
} from "@prc/shared";
import { neutralizeMarkdown, suggestionBlock, cleanSuggestion } from "./neutralize";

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

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

function lineComment(c: ReviewComment): string {
  const head = `**${c.severity.toUpperCase()} (${c.category}): ${oneLine(neutralizeMarkdown(c.title))}**`;
  const sug = c.suggestion === undefined ? null : cleanSuggestion(c.suggestion);
  const block = sug === null ? "" : `\n\n${suggestionBlock(sug)}`;
  const prose = `${head}\n\n${neutralizeMarkdown(c.body)}`;
  if (prose.length + block.length <= MAX_COMMENT_CHARS) return prose + block;
  // Too long with the suggestion: keep the prose (cut) and drop the suggestion.
  return truncate(prose, MAX_COMMENT_CHARS);
}

function foldedLine(c: ReviewComment): string {
  const where = `${c.path}:${c.endLine !== undefined ? `${c.line}-${c.endLine}` : c.line}`;
  return `- \`${neutralizeMarkdown(where).replace(/`/g, "'")}\` ${c.severity.toUpperCase()}: ${oneLine(
    neutralizeMarkdown(c.title),
  )}`;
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
  const folded: string[] = [];
  for (const idx of [...new Set(args.selectedIdxs)].sort((a, b) => a - b)) {
    const c = args.result.comments[idx];
    if (c === undefined) continue;
    const end = c.endLine ?? c.line;
    if (!index.isRangeAnchorable(c.path, c.line, end)) {
      foldedIdxs.push(idx);
      folded.push(foldedLine(c));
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
  const parts = [`**PR Review Copilot** (risk ${args.result.riskScore}/100)`];
  parts.push(neutralizeMarkdown(args.result.summary));
  if (folded.length > 0) {
    parts.push(`Findings that could not be anchored to the diff:\n${folded.join("\n")}`);
  }
  const marker = runMarker(args.runId);
  const body = `${truncate(parts.join("\n\n"), GITHUB_LIMITS.reviewBody - marker.length - 2)}\n\n${marker}`;
  const input = CreateReviewInput.parse({
    commitId: args.headSha,
    event: "COMMENT",
    body,
    comments,
  });
  return { input, anchoredIdxs, foldedIdxs };
}
