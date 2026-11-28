import {
  FixtureGitHubAdapter,
  OctokitReadAdapter,
  cachedPort,
  escapeHostile,
  type GitHubCacheStore,
  type SkippingReadPort,
} from "@prc/mcp-server/github";
import {
  GitHubError,
  truncate,
  type GitHubReadPort,
  type PullRequestInfo,
  type PullRequestRef,
} from "@prc/shared";
import { getDb } from "@/db/client";
import { serverEnv, type ServerEnv } from "@/lib/env";
import { getSample, listSamples } from "../samples";
import { createDbCacheStore } from "./db-cache-store";

export interface GitHubTarget {
  ref: PullRequestRef;
  /** Set for built-in samples: they always read from the fixture, never from GitHub. */
  sampleId?: string;
}

export interface GitHubPortDeps {
  env?: Pick<ServerEnv, "GITHUB_ADAPTER" | "GITHUB_TOKEN" | "GITHUB_POST_ALLOWLIST">;
  store?: GitHubCacheStore;
  /** Test seam for the HTTP layer. */
  fetch?: typeof fetch;
}

/** Names left out of a PR, escaped so bidi, zero-width and control characters show visibly. */
function skippedOf(
  port: { skippedFiles?(pr: PullRequestRef): string[] },
  pr: PullRequestRef,
): string[] {
  try {
    return (port.skippedFiles?.(pr) ?? [])
      .slice(0, 500)
      .map((n) => truncate(escapeHostile(n), 300));
  } catch {
    return [];
  }
}

const keyOf = (pr: PullRequestRef): string => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();

/**
 * Rejects private repositories outside the allowlist as `forbidden` before any other read is
 * served, so neither GitHub content nor cached content of such a repo reaches a run.
 */
export function allowlistGuard(
  port: GitHubReadPort & { skippedFiles?(pr: PullRequestRef): string[] },
  allowlist: readonly string[],
): SkippingReadPort {
  const allowed = new Set(allowlist.map((a) => a.toLowerCase()));
  const refuse = (pr: PullRequestRef, isPrivate: boolean): void => {
    if (isPrivate && !allowed.has(`${pr.owner}/${pr.repo}`.toLowerCase())) {
      throw new GitHubError("forbidden");
    }
  };
  const checked = new Map<string, Promise<PullRequestInfo>>();
  // Every getPullRequest result (fresh or not) is the access decision for later reads.
  const load = (pr: PullRequestRef): Promise<PullRequestInfo> => {
    const k = keyOf(pr);
    const p = port.getPullRequest(pr).then((info) => {
      refuse(pr, info.repoPrivate);
      return info;
    });
    checked.set(k, p);
    // A refusal is remembered; an upstream failure is retried on the next call.
    p.catch((err: unknown) => {
      if (!(err instanceof GitHubError) || err.code !== "forbidden") checked.delete(k);
    });
    return p;
  };
  const check = async (pr: PullRequestRef): Promise<void> => {
    await (checked.get(keyOf(pr)) ?? load(pr));
  };
  const guarded =
    <A extends unknown[], R>(fn: (pr: PullRequestRef, ...a: A) => Promise<R>) =>
    async (pr: PullRequestRef, ...a: A): Promise<R> => {
      await check(pr);
      return fn(pr, ...a);
    };
  return {
    getPullRequest: load,
    skippedFiles: (pr) => skippedOf(port, pr),
    listChangedFiles: guarded((pr, h: string) => port.listChangedFiles(pr, h)),
    getTree: guarded((pr, h: string) => port.getTree(pr, h)),
    getFileContent: guarded((pr, p: string, s: string) => port.getFileContent(pr, p, s)),
    listReviewComments: guarded((pr, h: string) => port.listReviewComments(pr, h)),
    listCommitAuthors: guarded((pr, h: string, p?: string) => port.listCommitAuthors(pr, h, p)),
  };
}

function fixturePort(sampleId: string | undefined): SkippingReadPort {
  const ids = sampleId === undefined ? listSamples().map((s) => s.id) : [sampleId];
  const fixtures = ids.flatMap((id) => {
    const sample = getSample(id);
    return sample ? [sample.fixture] : [];
  });
  if (sampleId !== undefined && fixtures.length === 0) throw new GitHubError("not_found");
  const adapter = new FixtureGitHubAdapter(fixtures);
  return {
    getPullRequest: (pr) => adapter.getPullRequest(pr),
    listChangedFiles: (pr, h) => adapter.listChangedFiles(pr, h),
    getTree: (pr, h) => adapter.getTree(pr, h),
    getFileContent: (pr, p, s) => adapter.getFileContent(pr, p, s),
    listReviewComments: (pr, h) => adapter.listReviewComments(pr, h),
    listCommitAuthors: (pr, h, p) => adapter.listCommitAuthors(pr, h, p),
    skippedFiles: (pr) => skippedOf(adapter, pr),
  };
}

/**
 * The read port for one run. Samples and `GITHUB_ADAPTER=fixture` use the in-memory fixture;
 * anything else uses the cached Octokit adapter behind the private-repo allowlist. The token is
 * passed only when `GITHUB_TOKEN` is set (public repos work without it). One port per run: the
 * Octokit adapter enforces a per-instance request budget and reuses its first pull request
 * result, so T24's post-time eligibility check must call this again for a fresh port and never
 * reuse the run's port.
 */
export function getGitHubReadPort(
  target: GitHubTarget,
  deps: GitHubPortDeps = {},
): SkippingReadPort {
  const env = deps.env ?? serverEnv();
  if (target.sampleId !== undefined || env.GITHUB_ADAPTER === "fixture") {
    return fixturePort(target.sampleId);
  }
  const octokit = new OctokitReadAdapter({
    token: env.GITHUB_TOKEN?.reveal(),
    fetch: deps.fetch,
  });
  const store = deps.store ?? createDbCacheStore(getDb());
  return allowlistGuard(cachedPort(octokit, store), env.GITHUB_POST_ALLOWLIST);
}
