"use client";

import { useCallback, useMemo, useState } from "react";
import type { PostState, ReviewResult } from "@prc/shared";
import { PostReviewPanel } from "@/components/posting/post-review-panel";
import { ReviewResultView } from "@/components/review";

export interface RunReviewClientProps {
  runId: string;
  /** Output of `ReviewResult.parse`; never raw model JSON. */
  result: ReviewResult;
  partial: boolean;
  skippedFiles: readonly string[];
  prUrl: string;
  post: PostState | null;
  /** Fixed string explaining why posting is unavailable; null when eligible. */
  disabledReason: string | null;
}

/** Owns the comment selection shared by the result view and the post panel. */
export function RunReviewClient({
  runId,
  result,
  partial,
  skippedFiles,
  prUrl,
  post,
  disabledReason,
}: RunReviewClientProps) {
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const onChange = useCallback((next: ReadonlySet<number>) => setSelected(next), []);
  const selection = useMemo(() => ({ selected, onChange }), [selected, onChange]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ReviewResultView
        result={result}
        partial={partial}
        skippedFiles={skippedFiles}
        selection={selection}
      />
      <PostReviewPanel
        runId={runId}
        commentCount={result.comments.length}
        selected={selected}
        onSelectionChange={onChange}
        disabledReason={disabledReason}
        prUrl={prUrl}
        post={post}
      />
    </div>
  );
}
