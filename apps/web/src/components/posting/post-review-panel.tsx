import type { PostState } from "@prc/shared";

export interface PostReviewPanelProps {
  runId: string;
  /** Total comments in the review result. */
  commentCount: number;
  /** Controlled selection shared with `ReviewResultView`; indexes into `result.comments`. */
  selected: ReadonlySet<number>;
  onSelectionChange: (next: ReadonlySet<number>) => void;
  /** Why posting is unavailable (no token, repo not allowlisted, run not finished...); null when eligible. */
  disabledReason: string | null;
  /** Pull request URL, for the posted-state link. */
  prUrl: string;
  /** Posting state of the run (`RunDetail.post`), when a post was attempted. */
  post?: PostState | null;
}

/** STUB (T14): final props only. T28 implements posting; T25 and T26 mount it. */
export function PostReviewPanel({ commentCount, selected, disabledReason }: PostReviewPanelProps) {
  return (
    <section aria-label="Post review" className="rounded border border-slate-400 p-3 text-sm">
      <p>
        {selected.size} of {commentCount} comments selected.
      </p>
      <p>{disabledReason ?? "Posting is not available yet."}</p>
      <button type="button" disabled className="mt-2 rounded border px-3 py-1 disabled:opacity-60">
        Post review
      </button>
    </section>
  );
}
