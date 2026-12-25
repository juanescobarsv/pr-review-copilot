import type { RunStatus } from "@prc/shared";

export const MAX_COMMENTS = 15;
export const MAX_COMMENT_BODY_CHARS = 1500;
export const MAX_TITLE_CHARS = 120;
export const MAX_SUMMARY_CHARS = 2000;
export const MAX_SUGGESTION_CHARS = 4000;
/** Minimum riskScore when any comment is `critical`. */
export const CRITICAL_MIN_RISK = 70;
export const MAX_REPAIR_ISSUES = 10;
export const MAX_ISSUE_CHARS = 200;

/** Raw model output above this is `invalid_output` before any parsing or regex runs. */
export const MAX_RAW_CHARS = 256 * 1024;
/** Hard cap per text field before any regex runs (redaction happens before the final clamp). */
export const FIELD_CAP_CHARS = 20_000;
/** Diff lines longer than this are skipped when harvesting secrets. */
export const MAX_LINE_CHARS = 2000;
export const MIN_SECRET_CHARS = 8;
/** The longest values are kept, so a low cap drops short passwords that no pattern recognises. */
export const MAX_SECRET_VALUES = 1000;
export const MAX_SECRET_VALUE_CHARS = 200;
/** Budget for the "not posted inline" note so the model's summary is never displaced. */
export const FOLDED_NOTE_CHARS = 560;
export const FOLDED_PATH_CHARS = 120;

export type LimitKind = "max_turns" | "max_budget" | "timeout" | "aborted";

/** Turn and cost caps end a run as `capped`; the time cap ends it as `timed_out`; an abort as `cancelled`. */
export function mapLimitToStatus(limit: LimitKind): { status: RunStatus; code: LimitKind } {
  switch (limit) {
    case "max_turns":
      return { status: "capped", code: "max_turns" };
    case "max_budget":
      return { status: "capped", code: "max_budget" };
    case "timeout":
      return { status: "timed_out", code: "timeout" };
    case "aborted":
      return { status: "cancelled", code: "aborted" };
  }
}

/** Truncates to `max` UTF-16 units, ending with an ellipsis; never splits a surrogate pair. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = Math.max(0, max - 1);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${text.slice(0, end)}…`;
}
