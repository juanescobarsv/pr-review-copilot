import type { RunStatus } from "@prc/shared";
import type { PostRefusal } from "./reasons";

/** The run fields eligibility looks at. */
export interface EligibilityRun {
  status: RunStatus;
  owner: string;
  repo: string;
  headSha: string | null;
  repoPrivate: boolean | null;
  /** Status of the stored `posted_reviews` row, if any. */
  postStatus?: "pending" | "posted" | "failed" | null;
}

export interface EligibilityEnv {
  GITHUB_ADAPTER: "octokit" | "fixture";
  GITHUB_TOKEN?: unknown;
  GITHUB_POST_ALLOWLIST: readonly string[];
}

export type Eligibility = { allowed: true } | { allowed: false; reason: PostRefusal };

/**
 * Cheap, local checks before anything touches GitHub. The privacy and head checks against live
 * GitHub happen in the post service. The run's source is deliberately not a criterion: stale
 * head, allowlist and privacy checks cover seeded and recorded rows.
 */
export function getPostEligibility(run: EligibilityRun, env: EligibilityEnv): Eligibility {
  if (run.postStatus === "posted") return { allowed: false, reason: "already_posted" };
  if (run.status !== "succeeded") return { allowed: false, reason: "not_succeeded" };
  if (run.headSha === null) return { allowed: false, reason: "no_head_sha" };
  if (env.GITHUB_ADAPTER === "octokit" && env.GITHUB_TOKEN === undefined) {
    return { allowed: false, reason: "no_token" };
  }
  const key = `${run.owner}/${run.repo}`.toLowerCase();
  if (!env.GITHUB_POST_ALLOWLIST.includes(key))
    return { allowed: false, reason: "not_allowlisted" };
  // Unknown privacy is treated as public.
  if (run.repoPrivate !== true) return { allowed: false, reason: "repo_public" };
  return { allowed: true };
}
