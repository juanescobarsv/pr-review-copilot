import { Fragment } from "react";
import { parsePatch, type ChangedFile, type DiffLine, type ReviewComment } from "@prc/shared";
import { CommentCard } from "./comment-card";
import { revealHidden, safeRowText } from "./reveal-hidden";

export interface IndexedComment {
  comment: ReviewComment;
  index: number;
}

/** Rows of context kept around each commented row. */
const CONTEXT_ROWS = 5;
export const MAX_ROWS_PER_FILE = 400;
export const MAX_ROWS_PER_VIEW = 1500;

type Segment = { kind: "row"; line: DiffLine } | { kind: "gap"; hidden: number } | { kind: "hunk" };

export interface DiffPlan {
  file: ChangedFile;
  segments: Segment[];
  /** Inline comments keyed by new-side line. */
  inline: Map<number, IndexedComment[]>;
  /** Comments that cannot be shown inline (off-diff, or beyond the row cap). */
  offDiff: IndexedComment[];
  rows: number;
  truncated: boolean;
}

/**
 * Parses the patch once and decides, per comment, inline vs off-diff. Same rule as
 * `buildDiffIndex(...).isRangeAnchorable(path, line, endLine ?? line)` (both ends inside the
 * new-side range of one hunk). Range comments render under their START line; the end line
 * only matters for the anchorability check. Only windows around commented rows are rendered,
 * bounded by `maxRows` (callers pass the remaining per-view budget).
 */
export function planDiff(
  file: ChangedFile,
  comments: readonly IndexedComment[],
  maxRows: number,
): DiffPlan {
  const budget = Math.max(0, Math.min(maxRows, MAX_ROWS_PER_FILE));
  const hunks = file.patch === undefined || file.status === "removed" ? [] : parsePatch(file.patch);
  const ranges = hunks.map((h) => {
    const nums = h.lines.flatMap((l) => (l.newLine === null ? [] : [l.newLine]));
    return [nums[0] ?? 1, nums[nums.length - 1] ?? 0] as const;
  });
  const wanted = new Map<number, IndexedComment[]>();
  const offDiff: IndexedComment[] = [];
  for (const c of comments) {
    const start = c.comment.line;
    const end = c.comment.endLine ?? start;
    const ok = ranges.some(([lo, hi]) => start >= lo && end <= hi && start <= end);
    if (ok) wanted.set(start, [...(wanted.get(start) ?? []), c]);
    else offDiff.push(c);
  }

  const segments: Segment[] = [];
  const inline = new Map<number, IndexedComment[]>();
  let rows = 0;
  let truncated = false;
  hunks: for (const h of hunks) {
    const keep = new Array<boolean>(h.lines.length).fill(false);
    let any = false;
    h.lines.forEach((l, i) => {
      if (l.newLine !== null && wanted.has(l.newLine)) {
        any = true;
        for (
          let j = Math.max(0, i - CONTEXT_ROWS);
          j <= Math.min(h.lines.length - 1, i + CONTEXT_ROWS);
          j++
        ) {
          keep[j] = true;
        }
      }
    });
    if (!any) continue;
    if (segments.length > 0) segments.push({ kind: "hunk" });
    let hidden = 0;
    for (let i = 0; i < h.lines.length; i++) {
      const line = h.lines[i];
      if (line === undefined) continue;
      if (!keep[i]) {
        hidden++;
        continue;
      }
      if (hidden > 0) {
        segments.push({ kind: "gap", hidden });
        hidden = 0;
      }
      if (rows >= budget) {
        truncated = true;
        break hunks;
      }
      segments.push({ kind: "row", line });
      rows++;
      const here = line.newLine === null ? undefined : wanted.get(line.newLine);
      if (here && line.newLine !== null) inline.set(line.newLine, here);
    }
    if (hidden > 0) segments.push({ kind: "gap", hidden });
  }
  for (const [line, list] of wanted) if (!inline.has(line)) offDiff.push(...list);
  offDiff.sort((a, b) => a.index - b.index);
  return { file, segments, inline, offDiff, rows, truncated };
}

export interface DiffViewProps {
  plan: DiffPlan;
  selection?: { selected: ReadonlySet<number>; onToggle: (index: number) => void };
}

const ROW = {
  add: "bg-green-100 dark:bg-green-950/60",
  del: "bg-red-100 dark:bg-red-950/60",
  context: "",
} as const;
const SIGN = { add: "+", del: "-", context: " " } as const;
const WORD = { add: "added ", del: "removed ", context: "unchanged " } as const;

export function DiffView({ plan, selection }: DiffViewProps) {
  const { file } = plan;
  const name = revealHidden(file.filename);
  const card = (c: IndexedComment) => (
    <li key={c.index} className="list-none">
      <CommentCard
        comment={c.comment}
        index={c.index}
        selected={selection?.selected.has(c.index)}
        onToggle={selection?.onToggle}
      />
    </li>
  );
  return (
    <section
      aria-label={`Diff of ${name}`}
      className="@container min-w-0 rounded border border-slate-400"
    >
      <h3 className="break-all border-b border-slate-400 bg-black/5 px-3 py-2 font-mono text-sm dark:bg-white/10">
        <bdi>{name}</bdi>
      </h3>
      {file.patch === undefined ? (
        <p className="p-3 text-sm">No diff available for this file.</p>
      ) : plan.segments.length > 0 ? (
        <div
          tabIndex={0}
          role="region"
          aria-label={`Scrollable diff for ${name}`}
          className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600"
        >
          <table className="w-full min-w-max border-collapse font-mono text-xs">
            <caption className="sr-only">Unified diff of {name}</caption>
            <tbody>
              {plan.segments.map((s, si) => {
                if (s.kind === "hunk") {
                  return (
                    <tr key={si} className="text-center opacity-70">
                      <td colSpan={3}>{"\u22EF"} next hunk</td>
                    </tr>
                  );
                }
                if (s.kind === "gap") {
                  return (
                    <tr key={si} className="text-center opacity-70">
                      <td colSpan={3}>
                        {"⋯"} {s.hidden} unchanged or uncommented lines hidden
                      </td>
                    </tr>
                  );
                }
                const l = s.line;
                const here = l.newLine === null ? undefined : plan.inline.get(l.newLine);
                return (
                  <Fragment key={si}>
                    <tr className={ROW[l.type]} data-line-type={l.type}>
                      <td className="w-10 select-none px-2 text-right opacity-70">
                        {l.oldLine ?? ""}
                      </td>
                      <td className="w-10 select-none px-2 text-right opacity-70">
                        {l.newLine ?? ""}
                      </td>
                      <td className="whitespace-pre pr-3">
                        <span aria-hidden="true">{SIGN[l.type]}</span>
                        <span className="sr-only">{WORD[l.type]}</span>
                        {safeRowText(l.text)}
                      </td>
                    </tr>
                    {here ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="whitespace-normal bg-white p-2 font-sans dark:bg-slate-950"
                        >
                          <ul className="sticky left-0 m-0 flex w-[calc(100cqw-1rem)] flex-col gap-2 p-0">
                            {here.map(card)}
                          </ul>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {plan.truncated ? (
        <p role="note" className="border-t border-slate-400 p-2 text-xs">
          Diff truncated: only the first {plan.rows} rows are shown.
        </p>
      ) : null}
      {plan.offDiff.length > 0 ? (
        <div
          role="group"
          aria-label="Comments outside the visible diff"
          className="border-t border-slate-400 p-3"
        >
          <p className="mb-2 text-xs font-semibold">Comments outside the visible diff</p>
          <ul className="m-0 flex flex-col gap-2 p-0">{plan.offDiff.map(card)}</ul>
        </div>
      ) : null}
    </section>
  );
}
