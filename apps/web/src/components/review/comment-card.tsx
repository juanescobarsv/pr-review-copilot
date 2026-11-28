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

export function CommentCard({ comment, index, selected, onToggle }: CommentCardProps) {
  const where = `${comment.path}:${comment.line}${comment.endLine ? `-${comment.endLine}` : ""}`;
  const label = `${comment.severity} ${comment.category} comment on ${where}: ${comment.title}`;
  return (
    <article
      tabIndex={0}
      aria-label={revealHidden(label)}
      data-comment-index={index}
      data-severity={comment.severity}
      className="rounded border border-slate-400 bg-white p-3 text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-slate-900 dark:text-white"
    >
      <div className="flex flex-wrap items-center gap-2">
        {onToggle ? (
          <input
            type="checkbox"
            checked={selected ?? false}
            onChange={() => onToggle(index)}
            aria-label={revealHidden(`Post comment: ${comment.title}`)}
            className="size-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          />
        ) : null}
        <SeverityBadge severity={comment.severity} />
        <CategoryBadge category={comment.category} />
        <h4 className="min-w-0 break-words text-sm font-semibold">{revealHidden(comment.title)}</h4>
      </div>
      <SafeMarkdown>{comment.body}</SafeMarkdown>
      {comment.suggestion !== undefined ? (
        <div className="mt-2">
          <p className="text-xs font-semibold">Suggested change</p>
          <pre
            aria-label="Suggested change"
            className="overflow-x-auto rounded border border-green-700 bg-green-50 p-2 text-xs text-green-950 dark:bg-green-950 dark:text-green-50"
          >
            <code>{revealHidden(comment.suggestion)}</code>
          </pre>
        </div>
      ) : null}
    </article>
  );
}
