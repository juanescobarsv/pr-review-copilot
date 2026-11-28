import type { RunDetail } from "@prc/shared";
import {
  getPostEligibility,
  type EligibilityEnv,
  type EligibilityRun,
} from "@/server/posting/eligibility";
import { REFUSAL_MESSAGES } from "@/server/posting/reasons";

/**
 * Fixed message (never DB or upstream text) explaining why posting is unavailable, or null when
 * the cheap local checks pass. The live stale-head check still happens on click.
 */
export function disabledReasonFor(
  run: Pick<RunDetail, "status" | "owner" | "repo" | "headSha" | "post">,
  repoPrivate: boolean | null,
  env: EligibilityEnv,
): string | null {
  const eligibilityRun: EligibilityRun = {
    status: run.status,
    owner: run.owner,
    repo: run.repo,
    headSha: run.headSha,
    repoPrivate,
    postStatus: run.post?.status ?? null,
  };
  const result = getPostEligibility(eligibilityRun, env);
  return result.allowed ? null : REFUSAL_MESSAGES[result.reason];
}
