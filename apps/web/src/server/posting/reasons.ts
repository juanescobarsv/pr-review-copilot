import { z } from "zod";

/** Why a review cannot be posted. Each reason maps to one FIXED string the UI may show. */
export const PostRefusal = z.enum([
  "run_not_found",
  "not_succeeded",
  "nothing_selected",
  "invalid_selection",
  "no_head_sha",
  "no_token",
  "not_allowlisted",
  "repo_public",
  "stale_head",
  "pr_unavailable",
  "in_progress",
  "already_posted",
  "github_rejected",
  "post_failed",
]);
export type PostRefusal = z.infer<typeof PostRefusal>;

export const REFUSAL_MESSAGES: Record<PostRefusal, string> = {
  run_not_found: "Run not found.",
  not_succeeded: "Only a run that finished successfully can be posted.",
  nothing_selected: "Select at least one comment to post.",
  invalid_selection: "The selection contains a comment that does not exist.",
  no_head_sha: "This run has no recorded head commit, so it cannot be posted.",
  no_token: "Posting is unavailable: no GitHub token is configured.",
  not_allowlisted: "Posting is limited to allowlisted repositories.",
  repo_public: "Posting is limited to private repositories.",
  stale_head: "The pull request changed after this review. Re-run the review before posting.",
  pr_unavailable: "The pull request could not be read from GitHub, so nothing was posted.",
  in_progress: "A post for this run is already in progress.",
  already_posted: "This review was already posted.",
  github_rejected: "GitHub rejected the review. Nothing was posted.",
  post_failed:
    "Posting failed, and the review may already be on GitHub. Try again to check: it is never posted twice.",
};
