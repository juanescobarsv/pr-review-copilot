import { describe, expect, it } from "vitest";
import { getPostEligibility, type EligibilityEnv, type EligibilityRun } from "./eligibility";
import { PostRefusal, REFUSAL_MESSAGES } from "./reasons";

const run: EligibilityRun = {
  status: "succeeded",
  owner: "Acme",
  repo: "Shop",
  headSha: "a".repeat(40),
  repoPrivate: true,
};
const env: EligibilityEnv = {
  GITHUB_ADAPTER: "octokit",
  GITHUB_TOKEN: {},
  GITHUB_POST_ALLOWLIST: ["acme/shop"],
};

describe("getPostEligibility", () => {
  it("allows a succeeded run on an allowlisted private repo (case-insensitive)", () => {
    expect(getPostEligibility(run, env)).toEqual({ allowed: true });
  });

  it.each([
    [{ ...run, postStatus: "posted" as const }, env, "already_posted"],
    [{ ...run, status: "failed" as const }, env, "not_succeeded"],
    [{ ...run, status: "cancelled" as const }, env, "not_succeeded"],
    [{ ...run, headSha: null }, env, "no_head_sha"],
    [run, { ...env, GITHUB_TOKEN: undefined }, "no_token"],
    [run, { ...env, GITHUB_POST_ALLOWLIST: [] }, "not_allowlisted"],
    [run, { ...env, GITHUB_POST_ALLOWLIST: ["acme/shop2"] }, "not_allowlisted"],
    [{ ...run, repoPrivate: false }, env, "repo_public"],
    [{ ...run, repoPrivate: null }, env, "repo_public"],
  ] as const)("refuses with %#", (r, e, reason) => {
    expect(getPostEligibility(r, e)).toEqual({ allowed: false, reason });
  });

  it("fixture mode needs no token and does not refuse by run source", () => {
    expect(
      getPostEligibility(run, { ...env, GITHUB_ADAPTER: "fixture", GITHUB_TOKEN: undefined }),
    ).toEqual({
      allowed: true,
    });
  });

  it("has one fixed message per reason", () => {
    for (const reason of PostRefusal.options)
      expect(REFUSAL_MESSAGES[reason].length).toBeGreaterThan(5);
  });
});
