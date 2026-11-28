import type { ApiError } from "@prc/shared";

/** Client-side failures that have no server code. */
export type ClientErrorCode =
  "invalid_stream" | "network" | "stream_ended" | "bad_response" | "rate_limited";
export type RunErrorKind = ApiError["code"] | ClientErrorCode;

/** Fixed, user-visible messages. Server and model text never reaches the UI. */
const MESSAGES: Record<RunErrorKind, string> = {
  invalid_request: "The request was not valid. Check the pull request URL and options.",
  budget_exceeded: "The daily review budget is used up. Try again after it resets.",
  github_not_found: "That pull request could not be found.",
  github_forbidden: "GitHub denied access to that pull request.",
  github_rate_limited: "GitHub is rate limiting requests. Try again shortly.",
  github_unavailable: "GitHub is unavailable right now. Try again shortly.",
  max_turns: "The review stopped at its turn limit.",
  max_budget: "The review stopped at its cost limit.",
  timeout: "The review timed out.",
  invalid_output: "The model returned a review that failed validation.",
  model_error: "The model could not complete the review.",
  aborted: "The review was stopped.",
  engine_unavailable: "The review engine is unavailable right now.",
  no_recording:
    "There is no recording for this pull request. Recorded reviews cover the sample PRs; other PRs need a live engine.",
  orphaned: "The review was interrupted before it finished.",
  internal: "Something went wrong while running the review.",
  conflict: "That action conflicts with the current state of the run.",
  stale_head: "The pull request changed since this review ran.",
  invalid_stream: "The review stream sent data that could not be read.",
  network: "The connection to the server failed.",
  stream_ended: "The review stream ended before the run finished.",
  bad_response: "The server sent an unexpected response.",
  rate_limited: "Too many requests. Try again shortly.",
};

export function toErrorKind(code: string): RunErrorKind {
  return Object.hasOwn(MESSAGES, code) ? (code as RunErrorKind) : "internal";
}

export function errorMessage(code: string): string {
  return MESSAGES[toErrorKind(code)];
}

/** Failures a retry of the same request cannot fix: no "Try again" button for these. */
const NOT_RETRYABLE: ReadonlySet<RunErrorKind> = new Set([
  "no_recording",
  "github_not_found",
  "invalid_request",
]);

export function isRetryable(code: string): boolean {
  return !NOT_RETRYABLE.has(toErrorKind(code));
}
