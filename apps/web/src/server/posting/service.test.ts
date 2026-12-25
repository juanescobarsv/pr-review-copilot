import { eq } from "drizzle-orm";
import {
  GitHubError,
  Secret,
  type ChangedFile,
  type CreateReviewInput,
  type GitHubReadPort,
  type GitHubWritePort,
  type PostedReview,
  type PullRequestInfo,
} from "@prc/shared";
import { expect, it } from "vitest";
import type { Db } from "@/db/client";
import { postedReviews, reviewRuns } from "@/db/schema";
import { describeDb, withTestDb, type TestDb } from "@/db/test-db";
import { handlePost } from "./handler";
import { runMarker } from "./payload";
import { PENDING_STALE_SECONDS, postReview, type PostDeps } from "./service";
import { FixtureWriteAdapter } from "./write-adapters";

const HEAD = "a".repeat(40);
const patch = ["@@ -1,3 +1,4 @@", " a", "-b", "+b2", "+b3", " c"].join("\n");
const files: ChangedFile[] = [
  { filename: "a.ts", status: "modified", additions: 2, deletions: 1, changes: 3, patch },
];
const result = {
  summary: "Summary",
  riskScore: 30,
  comments: [
    { path: "a.ts", line: 2, severity: "major", category: "bug", title: "T0", body: "B0" },
    { path: "a.ts", line: 3, severity: "info", category: "style", title: "T1", body: "B1" },
  ],
};
const TOKEN = ["tok", "en-for-tests"].join("");

const info = (over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  title: "t",
  body: null,
  labels: [],
  state: "open",
  draft: false,
  author: "x",
  headSha: HEAD,
  baseSha: "b".repeat(40),
  headRef: "h",
  baseRef: "m",
  repoPrivate: true,
  htmlUrl: "https://github.com/acme/shop/pull/7",
  changedFiles: 1,
  additions: 2,
  deletions: 1,
  commits: 1,
  ...over,
});

function readPort(over: Partial<PullRequestInfo> = {}, fail?: GitHubError) {
  const calls = { getPullRequest: 0 };
  const port = {
    async getPullRequest() {
      calls.getPullRequest++;
      if (fail) throw fail;
      return info(over);
    },
    async listChangedFiles() {
      return files;
    },
  } as unknown as GitHubReadPort;
  return { port, calls };
}

function deps(db: TestDb, extra: Partial<PostDeps> = {}): PostDeps {
  return {
    db: db as unknown as Db,
    env: {
      GITHUB_ADAPTER: "octokit",
      GITHUB_TOKEN: new Secret(TOKEN),
      GITHUB_POST_ALLOWLIST: ["acme/shop"],
    },
    readPort: () => readPort().port,
    writePort: () => new FixtureWriteAdapter(),
    ...extra,
  };
}

async function seed(db: TestDb, over: Partial<typeof reviewRuns.$inferInsert> = {}) {
  const [row] = await db
    .insert(reviewRuns)
    .values({
      prUrl: "https://github.com/acme/shop/pull/7",
      owner: "acme",
      repo: "shop",
      prNumber: 7,
      headSha: HEAD,
      repoPrivate: true,
      engine: "replay",
      model: "claude-haiku-5-5",
      status: "succeeded",
      result,
      ...over,
    })
    .returning({ id: reviewRuns.id });
  return (row as { id: string }).id;
}

const reason = (o: Awaited<ReturnType<typeof postReview>>) => (o.ok ? "ok" : o.reason);

describeDb("postReview", () => {
  it("posts selected comments once and repeat calls return the stored result without GitHub", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const writer = new FixtureWriteAdapter();
      const read = readPort();
      const d = deps(db, { writePort: () => writer, readPort: () => read.port });
      const first = await postReview({ runId: id, commentIdxs: [1] }, d);
      expect(first).toMatchObject({ ok: true, alreadyPosted: false, commentIdxs: [1] });
      const second = await postReview({ runId: id, commentIdxs: [0, 1] }, d);
      expect(second).toMatchObject({ ok: true, alreadyPosted: true, commentIdxs: [1] });
      expect(writer.reviews).toHaveLength(1);
      expect(read.calls.getPullRequest).toBe(1);
      const [row] = await db.select().from(postedReviews).where(eq(postedReviews.runId, id));
      expect(row).toMatchObject({ status: "posted", headSha: HEAD, commentIdxs: [1] });
      const payload = row?.payload as CreateReviewInput;
      expect(payload.event).toBe("COMMENT");
      expect(payload.comments).toHaveLength(1);
      expect(payload.body).toContain(runMarker(id));
    });
  });

  it("concurrent posts create one review", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const writer = new FixtureWriteAdapter();
      const d = deps(db, { writePort: () => writer });
      const outs = await Promise.all([
        postReview({ runId: id, commentIdxs: [0] }, d),
        postReview({ runId: id, commentIdxs: [0] }, d),
        postReview({ runId: id, commentIdxs: [0] }, d),
      ]);
      expect(writer.reviews.length).toBe(1);
      expect(outs.filter((o) => o.ok && !o.alreadyPosted)).toHaveLength(1);
      expect(outs.every((o) => o.ok || o.reason === "in_progress")).toBe(true);
    });
  });

  it("refuses with fixed reasons", async () => {
    await withTestDb(async (db) => {
      const ok = await seed(db);
      const base = deps(db);
      expect(reason(await postReview({ runId: "nope", commentIdxs: [0] }, base))).toBe(
        "run_not_found",
      );
      expect(reason(await postReview({ runId: ok, commentIdxs: [] }, base))).toBe(
        "nothing_selected",
      );
      expect(reason(await postReview({ runId: ok, commentIdxs: [5] }, base))).toBe(
        "invalid_selection",
      );
      expect(reason(await postReview({ runId: ok, commentIdxs: [-1] }, base))).toBe(
        "invalid_selection",
      );
      const failed = await seed(db, { status: "failed" });
      expect(reason(await postReview({ runId: failed, commentIdxs: [0] }, base))).toBe(
        "not_succeeded",
      );
      const pub = await seed(db, { repoPrivate: false });
      expect(reason(await postReview({ runId: pub, commentIdxs: [0] }, base))).toBe("repo_public");
      const noToken = deps(db, { env: { ...base.env, GITHUB_TOKEN: undefined } });
      expect(reason(await postReview({ runId: ok, commentIdxs: [0] }, noToken))).toBe("no_token");
      const notAllowed = deps(db, { env: { ...base.env, GITHUB_POST_ALLOWLIST: [] } });
      expect(reason(await postReview({ runId: ok, commentIdxs: [0] }, notAllowed))).toBe(
        "not_allowlisted",
      );
      expect(await db.select().from(postedReviews)).toHaveLength(0);
    });
  });

  it("checks privacy and head against a fresh GitHub read", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const stale = deps(db, { readPort: () => readPort({ headSha: "c".repeat(40) }).port });
      expect(reason(await postReview({ runId: id, commentIdxs: [0] }, stale))).toBe("stale_head");
      const nowPublic = deps(db, { readPort: () => readPort({ repoPrivate: false }).port });
      expect(reason(await postReview({ runId: id, commentIdxs: [0] }, nowPublic))).toBe(
        "repo_public",
      );
      const forbidden = deps(db, {
        readPort: () => readPort({}, new GitHubError("forbidden")).port,
      });
      expect(reason(await postReview({ runId: id, commentIdxs: [0] }, forbidden))).toBe(
        "not_allowlisted",
      );
      const down = deps(db, { readPort: () => readPort({}, new GitHubError("network")).port });
      expect(reason(await postReview({ runId: id, commentIdxs: [0] }, down))).toBe(
        "pr_unavailable",
      );
      expect(await db.select().from(postedReviews)).toHaveLength(0);
    });
  });

  it("a 422 leaves the row failed with a fixed reason and a retry can succeed", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const rejecting: GitHubWritePort = {
        findReviewByMarker: async () => null,
        createReview: async () => {
          throw new GitHubError("unprocessable");
        },
      };
      const out = await postReview(
        { runId: id, commentIdxs: [0] },
        deps(db, { writePort: () => rejecting }),
      );
      expect(reason(out)).toBe("github_rejected");
      const [row] = await db.select().from(postedReviews).where(eq(postedReviews.runId, id));
      expect(row).toMatchObject({
        status: "failed",
        error: "github_rejected",
        githubReviewId: null,
      });
      const retry = await postReview({ runId: id, commentIdxs: [0] }, deps(db));
      expect(retry.ok).toBe(true);
      const [after] = await db.select().from(postedReviews).where(eq(postedReviews.runId, id));
      expect(after).toMatchObject({ status: "posted", attempts: 2 });
    });
  });

  it("network failures are post_failed and never leak upstream text", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const boom: GitHubWritePort = {
        findReviewByMarker: async () => null,
        createReview: async () => {
          throw new Error("SELECT secret FROM x -- " + TOKEN);
        },
      };
      const out = await postReview(
        { runId: id, commentIdxs: [0] },
        deps(db, { writePort: () => boom }),
      );
      expect(JSON.stringify(out)).not.toContain(TOKEN);
      expect(reason(out)).toBe("post_failed");
    });
  });

  it("after a crash the marker lookup adopts the existing review instead of duplicating", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      await db.insert(postedReviews).values({
        runId: id,
        status: "pending",
        headSha: HEAD,
        commentIdxs: [0],
        attempts: 1,
        updatedAt: new Date(Date.now() - (PENDING_STALE_SECONDS + 5) * 1000),
      });
      const existing: PostedReview = {
        id: 777,
        htmlUrl: "https://github.com/acme/shop/pull/7#r777",
        commitId: HEAD,
      };
      let created = 0;
      const writer: GitHubWritePort = {
        findReviewByMarker: async (_pr, marker) => (marker === runMarker(id) ? existing : null),
        createReview: async () => {
          created++;
          return existing;
        },
      };
      const out = await postReview(
        { runId: id, commentIdxs: [0] },
        deps(db, { writePort: () => writer }),
      );
      expect(out).toMatchObject({ ok: true, githubReviewId: 777 });
      expect(created).toBe(0);
    });
  });

  it("after a lost response, a retry reports the comments GitHub has, not the new selection", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const github = new FixtureWriteAdapter();
      let lookups = 0;
      const writer: GitHubWritePort = {
        findReviewByMarker: async (pr, marker) => {
          // The second lookup fails: that attempt must not replace the stored selection either.
          if (++lookups === 2) throw new GitHubError("network");
          return github.findReviewByMarker(pr, marker);
        },
        createReview: async (pr, input) => {
          await github.createReview(pr, input);
          throw new GitHubError("network");
        },
      };
      const d = deps(db, { writePort: () => writer });
      const lost = await postReview({ runId: id, commentIdxs: [0] }, d);
      expect(lost).toMatchObject({ ok: false, reason: "post_failed" });
      expect(!lost.ok && lost.message).not.toContain("Nothing was posted");
      expect(reason(await postReview({ runId: id, commentIdxs: [1] }, d))).toBe("post_failed");
      const out = await postReview({ runId: id, commentIdxs: [1] }, d);
      expect(out).toMatchObject({ ok: true, alreadyPosted: true, commentIdxs: [0] });
      expect(github.reviews).toHaveLength(1);
      const [row] = await db.select().from(postedReviews).where(eq(postedReviews.runId, id));
      expect(row).toMatchObject({ status: "posted", commentIdxs: [0] });
      expect((row?.payload as CreateReviewInput).comments[0]?.body).toContain("T0");
    });
  });

  it("a retry after a clean rejection stores the new selection", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const github = new FixtureWriteAdapter();
      let reject = true;
      const writer: GitHubWritePort = {
        findReviewByMarker: (pr, marker) => github.findReviewByMarker(pr, marker),
        createReview: async (pr, input) => {
          if (reject) throw new GitHubError("unprocessable");
          return github.createReview(pr, input);
        },
      };
      const d = deps(db, { writePort: () => writer });
      await postReview({ runId: id, commentIdxs: [0] }, d);
      reject = false;
      const out = await postReview({ runId: id, commentIdxs: [1] }, d);
      expect(out).toMatchObject({ ok: true, alreadyPosted: false, commentIdxs: [1] });
      const [row] = await db.select().from(postedReviews).where(eq(postedReviews.runId, id));
      expect(row).toMatchObject({ status: "posted", commentIdxs: [1] });
      expect((row?.payload as CreateReviewInput).comments[0]?.body).toContain("T1");
    });
  });

  it("returns success with the review URL when the final status update fails", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const real = db.update.bind(db);
      let n = 0;
      const flaky = new Proxy(db, {
        get(t, k) {
          if (k === "update") {
            return (...a: Parameters<typeof real>) => {
              if (++n === 1) throw new Error("db down");
              return real(...a);
            };
          }
          return Reflect.get(t, k) as unknown;
        },
      });
      const out = await postReview({ runId: id, commentIdxs: [0] }, deps(flaky as TestDb));
      expect(out).toMatchObject({ ok: true, alreadyPosted: false });
      expect(out.ok && out.htmlUrl).toContain("github.com");
    });
  });

  it("a fresh pending claim reports in_progress", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      await db.insert(postedReviews).values({
        runId: id,
        status: "pending",
        headSha: HEAD,
        commentIdxs: [0],
        attempts: 1,
      });
      const writer = new FixtureWriteAdapter();
      const out = await postReview(
        { runId: id, commentIdxs: [0] },
        deps(db, { writePort: () => writer }),
      );
      expect(reason(out)).toBe("in_progress");
      expect(writer.reviews).toHaveLength(0);
    });
  });

  it("folds a comment that no longer anchors into the body", async () => {
    await withTestDb(async (db) => {
      const bad = {
        ...result,
        comments: [{ ...result.comments[0], line: 50 }, result.comments[1]],
      };
      const id = await seed(db, { result: bad });
      const writer = new FixtureWriteAdapter();
      const out = await postReview(
        { runId: id, commentIdxs: [0, 1] },
        deps(db, { writePort: () => writer }),
      );
      expect(out.ok).toBe(true);
      const input = writer.reviews[0]?.input as CreateReviewInput;
      expect(input.comments).toHaveLength(1);
      expect(input.body).toContain("could not be anchored");
    });
  });

  it("route handler: maps refusals to statuses, validates the body and the origin", async () => {
    await withTestDb(async (db) => {
      const id = await seed(db);
      const d = deps(db);
      const req = (body: string, headers: Record<string, string> = {}) =>
        new Request("http://localhost:3000/api/runs/x/post", {
          method: "POST",
          body,
          headers: { origin: "http://localhost:3000", ...headers },
        });
      const ok = await handlePost(req(JSON.stringify({ commentIdxs: [0] })), id, d);
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ ok: true, alreadyPosted: false });
      expect((await handlePost(req("not json"), id, d)).status).toBe(400);
      expect((await handlePost(req(JSON.stringify({ commentIdxs: ["a"] })), id, d)).status).toBe(
        400,
      );
      expect(
        (await handlePost(req(JSON.stringify({ commentIdxs: [0], event: "APPROVE" })), id, d))
          .status,
      ).toBe(200);
      expect(
        (
          await handlePost(
            req(JSON.stringify({ commentIdxs: [0] }), { origin: "https://evil.test" }),
            id,
            d,
          )
        ).status,
      ).toBe(403);
      const noOrigin = new Request("http://localhost:3000/x", {
        method: "POST",
        body: JSON.stringify({ commentIdxs: [0] }),
      });
      expect((await handlePost(noOrigin, id, d)).status).toBe(403);
      const missing = await handlePost(
        req(JSON.stringify({ commentIdxs: [0] })),
        "11111111-1111-4111-8111-111111111111",
        d,
      );
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({
        ok: false,
        reason: "run_not_found",
        message: "Run not found.",
      });
    });
  });
});
