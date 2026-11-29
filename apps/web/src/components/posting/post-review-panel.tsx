"use client";

import { useRef, useState } from "react";
import type { PostState } from "@prc/shared";
import { Panel } from "@/components/ui/panel";
import { buttonClass } from "@/components/ui/states";
import { PostRefusal, REFUSAL_MESSAGES } from "@/server/posting/reasons";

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

interface Posted {
  count: number;
  htmlUrl: string | null;
}

/** Only links to github.com are rendered as links. */
function safeGithubUrl(url: string | null): string | null {
  if (url === null) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "github.com" ? u.href : null;
  } catch {
    return null;
  }
}

/** Calls the app's own post route and maps the reply to fixed UI text; server text is never shown. */
async function callPost(runId: string, idxs: number[]): Promise<Posted | { message: string }> {
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/post`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commentIdxs: idxs }),
    });
    const body: unknown = await res.json();
    if (typeof body === "object" && body !== null && "ok" in body) {
      const b = body as Record<string, unknown>;
      if (b.ok === true && Array.isArray(b.commentIdxs)) {
        return {
          count: b.commentIdxs.length,
          htmlUrl: typeof b.htmlUrl === "string" ? b.htmlUrl : null,
        };
      }
      const reason = PostRefusal.safeParse(b.reason);
      if (reason.success) return { message: REFUSAL_MESSAGES[reason.data] };
    }
  } catch {
    // Network or parse failure: fall through to the fixed message.
  }
  return { message: REFUSAL_MESSAGES.post_failed };
}

export function PostReviewPanel({
  runId,
  commentCount,
  selected,
  onSelectionChange,
  disabledReason,
  prUrl,
  post,
}: PostReviewPanelProps) {
  const [posted, setPosted] = useState<Posted | null>(
    post?.status === "posted" ? { count: post.commentIdxs.length, htmlUrl: post.htmlUrl } : null,
  );
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const inFlight = useRef(false);

  const idxs = [...selected].filter((i) => i >= 0 && i < commentCount).sort((a, b) => a - b);
  const blocked = disabledReason !== null;
  const canPost = !blocked && !busy && idxs.length > 0 && posted === null;

  async function submit() {
    if (inFlight.current || !canPost) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    const outcome = await callPost(runId, idxs);
    if ("message" in outcome) setRefusal(outcome.message);
    else setPosted(outcome);
    setBusy(false);
    inFlight.current = false;
  }

  if (posted !== null) {
    const link = safeGithubUrl(posted.htmlUrl) ?? safeGithubUrl(prUrl);
    return (
      <Panel title="Post review">
        <div data-testid="post-state" data-state="posted" className="text-sm">
          <p role="status">
            <span aria-hidden="true" className="text-good-fg">
              ✓{" "}
            </span>
            Posted {posted.count} {posted.count === 1 ? "comment" : "comments"} as one review.{" "}
            {link !== null && (
              <a
                className="text-accent underline underline-offset-2"
                href={link}
                target="_blank"
                rel="noopener noreferrer"
              >
                View on GitHub
              </a>
            )}
          </p>
        </div>
      </Panel>
    );
  }

  const all = Array.from({ length: commentCount }, (_, i) => i);
  return (
    <Panel title="Post review">
      <div data-testid="post-state" data-state={blocked ? "disabled" : "ready"} className="text-sm">
        <p className="mb-2 font-mono text-xs text-fg-2 tabular-nums">
          {`${idxs.length} of ${commentCount} comments selected.`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={buttonClass("secondary")}
            disabled={busy || idxs.length === commentCount}
            onClick={() => onSelectionChange(new Set(all))}
          >
            Select all
          </button>
          <button
            type="button"
            className={buttonClass("secondary")}
            disabled={busy || idxs.length === 0}
            onClick={() => onSelectionChange(new Set())}
          >
            Select none
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canPost}
            aria-describedby={blocked ? "post-disabled-reason" : undefined}
            className={buttonClass("primary")}
          >
            {busy ? "Posting..." : "Post review"}
          </button>
        </div>
        {blocked && (
          <p
            id="post-disabled-reason"
            data-testid="post-disabled-reason"
            className="mt-2 text-fg-2"
          >
            {disabledReason}
          </p>
        )}
        {refusal !== null && (
          <p role="alert" className="mt-2 flex items-center gap-1.5 text-critical-fg">
            <span aria-hidden="true">✕</span>
            <span data-testid="post-refusal">{refusal}</span>
          </p>
        )}
      </div>
    </Panel>
  );
}
