import type { ChangedFile } from "./pr.js";

export interface DiffLine {
  type: "add" | "del" | "context";
  /** Line number on the old side; null for added lines. */
  oldLine: number | null;
  /** Line number on the new side; null for deleted lines. */
  newLine: number | null;
  text: string;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Parses a unified-diff patch (GitHub `patch` field, no file headers) into hunks. */
export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  const rows = patch.split("\n");
  if (rows[rows.length - 1] === "") rows.pop(); // final newline, not a context line
  let hunk: Hunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of rows) {
    const m = HEADER.exec(raw);
    if (m) {
      hunk = {
        oldStart: Number(m[1]),
        oldLines: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newLines: m[4] === undefined ? 1 : Number(m[4]),
        lines: [],
      };
      hunks.push(hunk);
      oldLine = hunk.oldStart;
      newLine = hunk.newStart;
      continue;
    }
    if (!hunk || raw.startsWith("\\")) continue; // "\ No newline at end of file"
    const text = raw.slice(1);
    if (raw.startsWith("+")) {
      hunk.lines.push({ type: "add", oldLine: null, newLine: newLine++, text });
    } else if (raw.startsWith("-")) {
      hunk.lines.push({ type: "del", oldLine: oldLine++, newLine: null, text });
    } else {
      hunk.lines.push({ type: "context", oldLine: oldLine++, newLine: newLine++, text });
    }
  }
  return hunks;
}

/** Leading `./` or `/` never changes which file a model means. */
export function stripPathPrefix(path: string): string {
  return path.replace(/^(?:\.\/|\/)+/, "");
}

export interface DiffIndex {
  /** True when the line exists on the new side of a hunk (added or context), ADR-019. */
  isAnchorable(path: string, line: number): boolean;
  /** True when both ends of a range lie on the new side of the same hunk (start <= end). */
  isRangeAnchorable(path: string, start: number, end: number): boolean;
}

/** Indexes new-side line ranges per hunk; renamed files are keyed by their new name. */
export function buildDiffIndex(files: readonly ChangedFile[]): DiffIndex {
  // New-side lines of one hunk are contiguous, so a hunk is one [first, last] range.
  const byPath = new Map<string, Array<[number, number]>>();
  for (const f of files) {
    if (f.status === "removed" || f.patch === undefined) continue;
    const ranges: Array<[number, number]> = [];
    for (const h of parsePatch(f.patch)) {
      const nums = h.lines.flatMap((l) => (l.newLine === null ? [] : [l.newLine]));
      const first = nums[0];
      const last = nums[nums.length - 1];
      if (first !== undefined && last !== undefined) ranges.push([first, last]);
    }
    byPath.set(f.filename, ranges);
  }
  const isRangeAnchorable = (path: string, start: number, end: number): boolean =>
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start <= end &&
    (byPath.get(path) ?? []).some(([lo, hi]) => start >= lo && end <= hi);
  return {
    isAnchorable: (path, line) => isRangeAnchorable(path, line, line),
    isRangeAnchorable,
  };
}
