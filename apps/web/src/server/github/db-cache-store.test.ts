import { expect, it } from "vitest";
import { FixtureGitHubAdapter, cachedPort } from "@prc/mcp-server/github";
import { describeDb, withTestDb } from "@/db/test-db";
import { githubCache } from "@/db/schema";
import { createDbCacheStore } from "./db-cache-store";

const HEAD = "a".repeat(40);

describeDb("createDbCacheStore", () => {
  it("round-trips a value, upserts on conflict and isolates keys", async () => {
    await withTestDb(async (db) => {
      const store = createDbCacheStore(db);
      expect(await store.get("o", "r", HEAD, "files")).toBeUndefined();
      await store.set("o", "r", HEAD, "files", [{ a: 1 }]);
      const first = await store.get("o", "r", HEAD, "files");
      expect(first?.value).toEqual([{ a: 1 }]);
      expect(first?.fetchedAt).toBeInstanceOf(Date);
      await store.set("o", "r", HEAD, "files", [{ a: 2 }]);
      expect((await store.get("o", "r", HEAD, "files"))?.value).toEqual([{ a: 2 }]);
      expect(await db.select().from(githubCache)).toHaveLength(1);
      expect(await store.get("o", "r", HEAD, "tree")).toBeUndefined();
      expect(await store.get("o", "other", HEAD, "files")).toBeUndefined();
      expect(await store.get("o", "r", "b".repeat(40), "files")).toBeUndefined();
    });
  });

  it("refreshes fetched_at on upsert and deletes expired rows of every repo", async () => {
    await withTestDb(async (db) => {
      const store = createDbCacheStore(db);
      await store.set("o", "r", HEAD, "files", [1]);
      const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
      await db.update(githubCache).set({ fetchedAt: old });
      await store.set("o", "r", HEAD, "files", [2]);
      const row = await store.get("o", "r", HEAD, "files");
      expect(row?.fetchedAt.getTime()).toBeGreaterThan(old.getTime() + 60 * 60 * 1000);

      const stale = new Date(Date.now() - 48 * 60 * 60 * 1000);
      await store.set("o", "r", HEAD, "tree", [3]);
      await store.set("x", "y", HEAD, "tree", [4]);
      await db.update(githubCache).set({ fetchedAt: stale });
      await store.set("o", "r", HEAD, "files", [5]);
      expect(await store.get("o", "r", HEAD, "tree")).toBeUndefined();
      expect(await store.get("x", "y", HEAD, "tree")).toBeUndefined();
      expect(await store.get("o", "r", HEAD, "files")).toBeDefined();
    });
  });

  it("backs cachedPort end to end", async () => {
    await withTestDb(async (db) => {
      const ref = { owner: "o", repo: "r", number: 1 };
      const inner = new FixtureGitHubAdapter([
        { ref, title: "t", body: null, base: {}, head: { "a.ts": "x\n" } },
      ]);
      let tree = 0;
      const counting = {
        ...inner,
        getPullRequest: inner.getPullRequest.bind(inner),
        listChangedFiles: inner.listChangedFiles.bind(inner),
        getFileContent: inner.getFileContent.bind(inner),
        listReviewComments: inner.listReviewComments.bind(inner),
        listCommitAuthors: inner.listCommitAuthors.bind(inner),
        getTree: (...a: Parameters<typeof inner.getTree>) => {
          tree++;
          return inner.getTree(...a);
        },
      };
      const port = cachedPort(counting, createDbCacheStore(db));
      const info = await port.getPullRequest(ref);
      const t1 = await port.getTree(ref, info.headSha);
      const t2 = await port.getTree(ref, info.headSha);
      expect(t2).toEqual(t1);
      expect(tree).toBe(1);
    });
  });
});
