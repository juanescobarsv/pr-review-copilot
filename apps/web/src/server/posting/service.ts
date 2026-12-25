import { and, eq, lt, or, sql } from "drizzle-orm";
import {
  GitHubError,
  ReviewResult,
  type GitHubReadPort,
  type GitHubWritePort,
  type PullRequestRef,
  type RunStatus,
} from "@prc/shared";
import type { Db } from "@/db/client";
import { postedReviews, reviewRuns } from "@/db/schema";
import type { ServerEnv } from "@/lib/env";
import { createDbCacheStore } from "../github/db-cache-store";
import { getGitHubReadPort } from "../github/factory";
import { getPostEligibility, type EligibilityEnv } from "./eligibility";
import { buildReviewPayload, runMarker } from "./payload";
import { PostRefusal, REFUSAL_MESSAGES } from "./reasons";
import { FixtureWriteAdapter, OctokitWriteAdapter } from "./write-adapters";

/** A `pending` claim older than this is assumed to belong to a crashed request and may be retaken. */
export const PENDING_STALE_SECONDS = 300;
export const MAX_SELECTED = 50;

export type PostOutcome =
  | {
      ok: true;
      alreadyPosted: boolean;
      githubReviewId: number;
      htmlUrl: string;
      commentIdxs: number[];
    }
  | { ok: false; reason: PostRefusal; message: string };

const refuse = (reason: PostRefusal): PostOutcome => ({
  ok: false,
  reason,
  message: REFUSAL_MESSAGES[reason],
});

export interface PostDeps {
  db: Db;
  env: Pick<ServerEnv, "GITHUB_ADAPTER" | "GITHUB_TOKEN" | "GITHUB_POST_ALLOWLIST">;
  /** Builds a FRESH read port for the post-time check; never reuse the run's port. */
  readPort?: (ref: PullRequestRef) => GitHubReadPort;
  /** The only place a write port is constructed (override in tests). */
  writePort?: () => GitHubWritePort;
}

function makeWritePort(env: PostDeps["env"]): GitHubWritePort | null {
  if (env.GITHUB_ADAPTER === "fixture") return new FixtureWriteAdapter();
  const token = env.GITHUB_TOKEN?.reveal();
  return token ? new OctokitWriteAdapter({ token }) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RunRow {
  status: RunStatus;
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string | null;
  repoPrivate: boolean | null;
  result: unknown;
}

async function loadRun(runId: string, db: Db): Promise<RunRow | null> {
  const [row] = await db
    .select({
      status: reviewRuns.status,
      owner: reviewRuns.owner,
      repo: reviewRuns.repo,
      prNumber: reviewRuns.prNumber,
      headSha: reviewRuns.headSha,
      repoPrivate: reviewRuns.repoPrivate,
      result: reviewRuns.result,
    })
    .from(reviewRuns)
    .where(eq(reviewRuns.id, runId))
    .limit(1);
  return row ?? null;
}

async function loadPost(runId: string, db: Db) {
  const [row] = await db
    .select()
    .from(postedReviews)
    .where(eq(postedReviews.runId, runId))
    .limit(1);
  return row ?? null;
}

function storedOutcome(row: NonNullable<Awaited<ReturnType<typeof loadPost>>>): PostOutcome {
  if (row.status === "posted" && row.githubReviewId !== null && row.htmlUrl !== null) {
    return {
      ok: true,
      alreadyPosted: true,
      githubReviewId: row.githubReviewId,
      htmlUrl: row.htmlUrl,
      commentIdxs: row.commentIdxs,
    };
  }
  return refuse("in_progress");
}

/**
 * Posts the selected comments of a succeeded run as ONE review (event COMMENT). Order: local
 * eligibility, stored result (no GitHub call on a repeat), live privacy and head check through a
 * fresh read port, payload with every comment re-anchored, one atomic claim, marker lookup, post.
 * Failures return fixed messages; upstream and database text never leaves this function.
 */
export async function postReview(
  input: { runId: string; commentIdxs: readonly number[] },
  deps: PostDeps,
): Promise<PostOutcome> {
  try {
    return await run(input, deps);
  } catch {
    return refuse("post_failed");
  }
}

async function run(
  input: { runId: string; commentIdxs: readonly number[] },
  deps: PostDeps,
): Promise<PostOutcome> {
  const { db, env } = deps;
  if (!UUID.test(input.runId)) return refuse("run_not_found");
  const row = await loadRun(input.runId, db);
  if (!row) return refuse("run_not_found");

  const existing = await loadPost(input.runId, db);
  if (existing?.status === "posted") return storedOutcome(existing);

  const elig = getPostEligibility(
    { ...row, postStatus: existing?.status ?? null },
    env as EligibilityEnv,
  );
  if (!elig.allowed) return refuse(elig.reason);
  const headSha = row.headSha as string;

  const parsed = ReviewResult.safeParse(row.result);
  if (!parsed.success) return refuse("not_succeeded");
  const idxs = [...new Set(input.commentIdxs)].sort((a, b) => a - b);
  if (idxs.length === 0) return refuse("nothing_selected");
  if (
    idxs.length > MAX_SELECTED ||
    idxs.some((i) => !Number.isInteger(i) || i < 0 || i >= parsed.data.comments.length)
  ) {
    return refuse("invalid_selection");
  }

  // Live check through a fresh port: privacy and head must come from GitHub now, never a cache.
  const ref: PullRequestRef = { owner: row.owner, repo: row.repo, number: row.prNumber };
  let files;
  try {
    const port = (
      deps.readPort ??
      ((r) => getGitHubReadPort({ ref: r }, { env, store: createDbCacheStore(db) }))
    )(ref);
    const info = await port.getPullRequest(ref);
    if (!info.repoPrivate) return refuse("repo_public");
    if (info.headSha !== headSha) return refuse("stale_head");
    files = await port.listChangedFiles(ref, headSha);
  } catch (err) {
    if (err instanceof GitHubError && err.code === "forbidden") return refuse("not_allowlisted");
    return refuse("pr_unavailable");
  }

  const built = buildReviewPayload({
    runId: input.runId,
    headSha,
    result: parsed.data,
    selectedIdxs: idxs,
    files,
  });

  const writer = deps.writePort ? deps.writePort() : makeWritePort(env);
  if (!writer) return refuse("no_token");

  // One atomic claim: insert, or retake a failed / crashed-pending row. Posted rows never match.
  const claimed = await db
    .insert(postedReviews)
    .values({
      runId: input.runId,
      status: "pending",
      headSha,
      commentIdxs: idxs,
      payload: built.input,
      attempts: 1,
    })
    .onConflictDoUpdate({
      target: postedReviews.runId,
      // The stored selection stays until GitHub confirms that no earlier attempt got through.
      set: {
        status: "pending",
        error: null,
        attempts: sql`${postedReviews.attempts} + 1`,
        updatedAt: sql`now()`,
      },
      setWhere: or(
        eq(postedReviews.status, "failed"),
        and(
          eq(postedReviews.status, "pending"),
          lt(postedReviews.updatedAt, sql`now() - make_interval(secs => ${PENDING_STALE_SECONDS})`),
        ),
      ),
    })
    .returning({ commentIdxs: postedReviews.commentIdxs, attempts: postedReviews.attempts });
  const claim = claimed[0];
  if (!claim) {
    const now = await loadPost(input.runId, db);
    return now ? storedOutcome(now) : refuse("in_progress");
  }

  let posted;
  let adopted = false;
  try {
    // A crash or lost response after GitHub accepted the review leaves no id: the marker finds it
    // again, and it holds the comments of that earlier attempt, not the ones selected now.
    posted = await writer.findReviewByMarker(ref, runMarker(input.runId));
    adopted = posted !== null;
    if (!posted) {
      if (claim.attempts > 1) {
        await db
          .update(postedReviews)
          .set({ headSha, commentIdxs: idxs, payload: built.input })
          .where(and(eq(postedReviews.runId, input.runId), eq(postedReviews.status, "pending")));
      }
      posted = await writer.createReview(ref, built.input);
    }
  } catch (err) {
    const reason: PostRefusal =
      err instanceof GitHubError && err.code === "unprocessable"
        ? "github_rejected"
        : "post_failed";
    await db
      .update(postedReviews)
      .set({ status: "failed", error: reason, updatedAt: sql`now()` })
      .where(and(eq(postedReviews.runId, input.runId), eq(postedReviews.status, "pending")))
      .catch(() => undefined);
    return refuse(reason);
  }

  try {
    await db
      .update(postedReviews)
      .set({
        status: "posted",
        githubReviewId: posted.id,
        htmlUrl: posted.htmlUrl,
        error: null,
        postedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(postedReviews.runId, input.runId), eq(postedReviews.status, "pending")));
  } catch {
    // GitHub accepted the review: report success. A retry finds it again through the marker.
    console.warn("posting: review posted but the status update failed");
  }
  return {
    ok: true,
    alreadyPosted: adopted,
    githubReviewId: posted.id,
    htmlUrl: posted.htmlUrl,
    commentIdxs: adopted ? claim.commentIdxs : idxs,
  };
}
