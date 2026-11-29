import type { ReviewComment } from "@prc/shared";
import { CategoryBadge, SeverityBadge } from "./badges";
import { revealHidden } from "./reveal-hidden";
import { SafeMarkdown } from "./safe-markdown";

export interface CommentCardProps {
  comment: ReviewComment;
  /** Index in `ReviewResult.comments`; also the index posted to the API. */
  index: number;
  /** When `onToggle` is set, the card shows a checkbox. */
  selected?: boolean;
  onToggle?: (index: number) => void;
}

/** One finding as a dense row: severity column, title and category, file:line, then the body. */
export function CommentCard({ comment, index, selected, onToggle }: CommentCardProps) {
  const where = `${comment.path}:${comment.line}${comment.endLine ? `-${comment.endLine}` : ""}`;
  const label = `${comment.severity} ${comment.category} comment on ${where}: ${comment.title}`;
  return (
    <article
      tabIndex={0}
      aria-label={revealHidden(label)}
      data-comment-index={index}
      data-severity={comment.severity}
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-panel border border-line bg-surface px-3 py-2 text-fg sm:grid-cols-[auto_5.5rem_minmax(0,1fr)]"
    >
      <div className="flex min-h-6 items-start pt-0.5">
        {onToggle ? (
          <input
            type="checkbox"
            checked={selected ?? false}
            onChange={() => onToggle(index)}
            aria-label={revealHidden(`Post comment: ${comment.title}`)}
            className="size-4 accent-accent"
          />
        ) : (
          <span className="size-0" />
        )}
      </div>
      <div className="flex items-start sm:pt-0.5">
        <SeverityBadge severity={comment.severity} />
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h4 className="min-w-0 text-sm font-medium break-words">
              {revealHidden(comment.title)}
            </h4>
            <CategoryBadge category={comment.category} />
          </div>
          <span className="font-mono text-xs text-fg-3 tabular-nums break-all">
            <bdi>{revealHidden(where)}</bdi>
          </span>
        </div>
        <div className="text-fg-2">
          <SafeMarkdown>{comment.body}</SafeMarkdown>
        </div>
        {comment.suggestion !== undefined ? (
          <div className="mt-2">
            <p className="text-xs font-medium text-fg-2">Suggested change</p>
            <pre
              aria-label="Suggested change"
              className="mt-1 overflow-x-auto rounded-code border border-line bg-raised p-2 font-mono text-xs"
            >
              <code>{revealHidden(comment.suggestion)}</code>
            </pre>
          </div>
        ) : null}
      </div>
    </article>
  );
}
