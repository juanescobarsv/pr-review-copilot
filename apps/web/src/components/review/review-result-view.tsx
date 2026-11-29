import type { ChangedFile, ReviewResult } from "@prc/shared";
import { Panel } from "@/components/ui/panel";
import { StatusPill } from "@/components/ui/status-pill";
import { CommentCard } from "./comment-card";
import {
  DiffView,
  MAX_ROWS_PER_VIEW,
  planDiff,
  type DiffPlan,
  type IndexedComment,
} from "./diff-view";
import { revealHidden } from "./reveal-hidden";
import { RiskGauge } from "./risk-gauge";
import { SafeMarkdown } from "./safe-markdown";

export interface ReviewSelection {
  /** Indexes into `result.comments`. */
  selected: ReadonlySet<number>;
  onChange: (next: ReadonlySet<number>) => void;
}

export interface ReviewResultViewProps {
  result: ReviewResult;
  /** Changed files with patches; without them comments are grouped by path. */
  files?: readonly ChangedFile[];
  partial?: boolean;
  skippedFiles?: readonly string[];
  /** Controlled selection; adds a checkbox per comment. */
  selection?: ReviewSelection;
}

export function ReviewResultView({
  result,
  files,
  partial,
  skippedFiles,
  selection,
}: ReviewResultViewProps) {
  const byPath = new Map<string, IndexedComment[]>();
  result.comments.forEach((comment, index) => {
    byPath.set(comment.path, [...(byPath.get(comment.path) ?? []), { comment, index }]);
  });

  const toggle = (index: number) => {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (!next.delete(index)) next.add(index);
    selection.onChange(next);
  };
  const sel = selection ? { selected: selection.selected, onToggle: toggle } : undefined;

  const filePaths = new Set((files ?? []).map((f) => f.filename));
  const plans = (files ?? []).reduce<DiffPlan[]>((acc, file) => {
    const comments = byPath.get(file.filename) ?? [];
    if (comments.length === 0) return acc;
    const used = acc.reduce((n, p) => n + p.rows, 0);
    return [...acc, planDiff(file, comments, MAX_ROWS_PER_VIEW - used)];
  }, []);
  const groupedPaths = [...byPath.keys()].filter((p) => !filePaths.has(p));

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section
        aria-label="Review summary"
        className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-3"
      >
        <RiskGauge score={result.riskScore} />
        <div className="border-t border-line pt-3 text-fg-2">
          <SafeMarkdown>{result.summary}</SafeMarkdown>
        </div>
      </section>

      {partial ? (
        <div role="note" className="rounded-panel border border-line bg-surface p-3 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <StatusPill tone="warning" icon="▲" label="Partial" />
            Partial review: some files were not analysed.
          </p>
          {skippedFiles && skippedFiles.length > 0 ? (
            <ul className="mt-1 list-disc pl-5 font-mono text-xs text-fg-2">
              {skippedFiles.map((f, i) => (
                <li key={`${i}-${f}`} className="break-all">
                  <bdi>{revealHidden(f)}</bdi>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <Panel
        title="Findings"
        meta={
          <span className="font-mono tabular-nums">
            {result.comments.length} {result.comments.length === 1 ? "comment" : "comments"}
          </span>
        }
        testId="review-findings"
      >
        <section aria-label="Review comments" className="flex min-w-0 flex-col gap-3">
          {result.comments.length === 0 ? <p className="text-sm text-fg-2">No comments.</p> : null}
          {plans.map((plan, i) => (
            <DiffView key={`${i}-${plan.file.filename}`} plan={plan} selection={sel} />
          ))}
          {groupedPaths.map((path) => (
            <section
              key={path}
              aria-label={`Comments on ${revealHidden(path)}`}
              className="flex flex-col gap-2"
            >
              <h3 className="font-mono text-xs font-medium break-all text-fg-2">
                <bdi>{revealHidden(path)}</bdi>
              </h3>
              <ul className="m-0 flex flex-col gap-2 p-0">
                {(byPath.get(path) ?? []).map((c) => (
                  <li key={c.index} className="list-none">
                    <CommentCard
                      comment={c.comment}
                      index={c.index}
                      selected={selection?.selected.has(c.index)}
                      onToggle={sel?.onToggle}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </section>
      </Panel>
    </div>
  );
}
