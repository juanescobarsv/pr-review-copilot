import { GitHubError, type GitHubReadPort, type PullRequestRef } from "@prc/shared";
import { describe, expect, it } from "vitest";
import { cachedPort, type CacheEntry, type GitHubCacheStore } from "./cache.js";
import { FixtureGitHubAdapter } from "./fixture.js";

const ref: PullRequestRef = { owner: "acme", repo: "shop", number: 1 };

function memoryStore(now: () => Date = () => new Date()) {
  const rows = new Map<string, CacheEntry>();
  const log: string[] = [];
  const store: GitHubCacheStore = {
    async get(o, r, h, k) {
      log.push(`get:${k}`);
      return rows.get(`${o}/${r}/${h}/${k}`);
    },
    async set(o, r, h, k, value) {
      log.push(`set:${k}`);
      rows.set(`${o}/${r}/${h}/${k}`, { value, fetchedAt: now() });
    },
  };
  return { store, rows, log };
}

/** A fixture adapter that counts every call. */
function countingPort(over: Partial<GitHubReadPort> = {}) {
  const inner = new FixtureGitHubAdapter([
    {
      ref,
      title: "t",
      body: null,
      base: { "a.ts": "one\n" },
      head: { "a.ts": "two\n", "b.ts": "x\n" },
      comments: [],
      commitAuthors: [{ login: "alice", name: "Alice", commits: 1 }],
    },
  ]);
  const calls: string[] = [];
  const wrap =
    <A extends unknown[], R>(name: keyof GitHubReadPort, fn: (...a: A) => Promise<R>) =>
    (...a: A) => {
      calls.push(name);
      return fn(...a);
    };
  const port: GitHubReadPort = {
    getPullRequest: wrap("getPullRequest", inner.getPullRequest.bind(inner)),
    listChangedFiles: wrap("listChangedFiles", inner.listChangedFiles.bind(inner)),
    getTree: wrap("getTree", inner.getTree.bind(inner)),
    getFileContent: wrap("getFileContent", inner.getFileContent.bind(inner)),
    listReviewComments: wrap("listReviewComments", inner.listReviewComments.bind(inner)),
    listCommitAuthors: wrap("listCommitAuthors", inner.listCommitAuthors.bind(inner)),
    ...over,
  };
  return { port, calls };
}

/** One review's worth of reads, the way the engine's tools make them. */
async function review(port: GitHubReadPort) {
  const info = await port.getPullRequest(ref);
  const files = await port.listChangedFiles(ref, info.headSha);
  const tree = await port.getTree(ref, info.headSha);
  const head = await port.getFileContent(ref, "a.ts", info.headSha);
  const base = await port.getFileContent(ref, "a.ts", info.baseSha);
  const comments = await port.listReviewComments(ref, info.headSha);
  const authors = await port.listCommitAuthors(ref, info.headSha);
  const pathAuthors = await port.listCommitAuthors(ref, info.headSha, "a.ts");
  return { info, files, tree, head, base, comments, authors, pathAuthors };
}

describe("cachedPort", () => {
  it("makes no GitHub call on a second review of the same head except getPullRequest", async () => {
    const { store } = memoryStore();
    const first = countingPort();
    const r1 = await review(cachedPort(first.port, store));
    expect(first.calls.filter((c) => c !== "getPullRequest").length).toBe(7);

    // New port instance (a new run), same store.
    const second = countingPort();
    const r2 = await review(cachedPort(second.port, store));
    expect(second.calls).toEqual(["getPullRequest"]);
    expect(r2).toEqual(r1);
  });

  it("verifies access through getPullRequest before the first cache lookup", async () => {
    const { store, log } = memoryStore();
    const warm = countingPort();
    await review(cachedPort(warm.port, store));
    log.length = 0;

    const denied = countingPort({
      getPullRequest: async () => {
        throw new GitHubError("not_found");
      },
    });
    const port = cachedPort(denied.port, store);
    await expect(port.listChangedFiles(ref, "0".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(port.getFileContent(ref, "a.ts", "0".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    expect(log).toEqual([]);
    expect(denied.calls).toEqual([]);
  });

  it("checks access once per instance, even when a read comes before getPullRequest", async () => {
    const { store } = memoryStore();
    const probe = countingPort();
    const info = await probe.port.getPullRequest(ref);
    const c = countingPort();
    const port = cachedPort(c.port, store);
    await port.listChangedFiles(ref, info.headSha);
    await port.getTree(ref, info.headSha);
    expect(c.calls.filter((x) => x === "getPullRequest")).toHaveLength(1);
  });

  it("does not remember a failed access check", async () => {
    const { store } = memoryStore();
    let n = 0;
    const c = countingPort();
    const flaky: GitHubReadPort = {
      ...c.port,
      getPullRequest: (pr) => {
        if (n++ === 0) return Promise.reject(new GitHubError("network"));
        return c.port.getPullRequest(pr);
      },
    };
    const port = cachedPort(flaky, store);
    await expect(port.getTree(ref, "0".repeat(40))).rejects.toMatchObject({ code: "network" });
    const info = await port.getPullRequest(ref);
    await expect(port.getTree(ref, info.headSha)).resolves.toBeDefined();
  });

  it("keys by head SHA: another head is a miss", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort();
    const port = cachedPort(c.port, store);
    const info = await port.getPullRequest(ref);
    await port.listChangedFiles(ref, info.headSha);
    expect([...rows.keys()]).toEqual([`acme/shop/${info.headSha}/files:pr1:base:${info.baseSha}`]);
    await expect(port.listChangedFiles(ref, "9".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("treats an invalid cached value as a miss and overwrites it", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort();
    const port = cachedPort(c.port, store);
    const info = await port.getPullRequest(ref);
    const fkey = `acme/shop/${info.headSha}/files:pr1:base:${info.baseSha}`;
    rows.set(fkey, {
      value: { files: [{ filename: "../x" }], skipped: [] },
      fetchedAt: new Date(),
    });
    const files = await port.listChangedFiles(ref, info.headSha);
    expect(files.map((f) => f.filename)).toEqual(["a.ts", "b.ts"]);
    expect(c.calls).toContain("listChangedFiles");
    expect(rows.get(fkey)?.value).toEqual({ files, skipped: [] });
  });

  it("survives a store that throws on get and set", async () => {
    const broken: GitHubCacheStore = {
      get: () => Promise.reject(new Error("SQL select ... params: secret")),
      set: () => Promise.reject(new Error("SQL insert ...")),
    };
    const c = countingPort();
    const port = cachedPort(c.port, broken);
    const info = await port.getPullRequest(ref);
    await expect(port.getTree(ref, info.headSha)).resolves.toMatchObject({ truncated: false });
  });

  it("expires entries by TTL, with a shorter one for review comments", async () => {
    let t = new Date("2026-01-01T00:00:00Z");
    const { store } = memoryStore(() => t);
    const opts = { now: () => t, ttlMs: 60 * 60 * 1000, commentsTtlMs: 60 * 1000 };
    const c1 = countingPort();
    const p1 = cachedPort(c1.port, store, opts);
    const info = await p1.getPullRequest(ref);
    await p1.listReviewComments(ref, info.headSha);
    await p1.getTree(ref, info.headSha);

    t = new Date(t.getTime() + 5 * 60 * 1000);
    const c2 = countingPort();
    const p2 = cachedPort(c2.port, store, opts);
    await p2.listReviewComments(ref, info.headSha);
    await p2.getTree(ref, info.headSha);
    expect(c2.calls).toEqual(["getPullRequest", "listReviewComments"]);
  });

  it("separates the commit-author keys for the PR and for a path", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort();
    const port = cachedPort(c.port, store);
    const info = await port.getPullRequest(ref);
    await port.listCommitAuthors(ref, info.headSha);
    await port.listCommitAuthors(ref, info.headSha, "a.ts");
    await port.listCommitAuthors(ref, info.headSha, "a.ts");
    expect(c.calls.filter((x) => x === "listCommitAuthors")).toHaveLength(2);
    expect(rows.size).toBe(2);
  });

  it("keys file content by the commit it was read at", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort();
    const port = cachedPort(c.port, store);
    const info = await port.getPullRequest(ref);
    await port.getFileContent(ref, "a.ts", info.headSha);
    await port.getFileContent(ref, "a.ts", info.baseSha);
    expect([...rows.keys()].sort()).toEqual(
      [`acme/shop/${info.headSha}/file:a.ts`, `acme/shop/${info.baseSha}/file:a.ts`].sort(),
    );
  });

  it("keeps two PRs at one head SHA apart (keys carry the PR number)", async () => {
    const { store, rows } = memoryStore();
    const head = "a".repeat(40);
    const base = "b".repeat(40);
    const info = { headSha: head, baseSha: base } as never;
    const mk = (n: number): GitHubReadPort => {
      const unused = () => Promise.reject(new GitHubError("not_found"));
      return {
        getPullRequest: () => Promise.resolve(info),
        listChangedFiles: () =>
          Promise.resolve([
            { filename: `pr${n}.ts`, status: "added", additions: 1, deletions: 0, changes: 1 },
          ]),
        getTree: unused,
        getFileContent: unused,
        listReviewComments: () =>
          Promise.resolve([
            {
              id: n,
              path: "a.ts",
              line: 1,
              author: null,
              authorIsBot: false,
              body: `c${n}`,
              createdAt: "x",
            },
          ]),
        listCommitAuthors: () => Promise.resolve([{ login: `u${n}`, name: "n", commits: n }]),
      };
    };
    const one = cachedPort(mk(1), store);
    const two = cachedPort(mk(2), store);
    const r1 = { ...ref, number: 1 };
    const r2 = { ...ref, number: 2 };
    await one.listChangedFiles(r1, head);
    await one.listReviewComments(r1, head);
    await one.listCommitAuthors(r1, head);
    expect((await two.listChangedFiles(r2, head))[0]?.filename).toBe("pr2.ts");
    expect((await two.listReviewComments(r2, head))[0]?.body).toBe("c2");
    expect((await two.listCommitAuthors(r2, head))[0]?.login).toBe("u2");
    expect(rows.size).toBe(6);
  });

  it("returns skipped file names on a cache hit too, and lower-cases owner and repo in keys", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort();
    const withSkips = { ...c.port, skippedFiles: () => ["bad\u27e8U+000A\u27e9name"] };
    const mixed = { owner: "Acme", repo: "Shop", number: 1 };
    const p1 = cachedPort(withSkips, store);
    const info = await p1.getPullRequest(mixed);
    await p1.listChangedFiles(mixed, info.headSha);
    expect(p1.skippedFiles(mixed)).toHaveLength(1);
    expect([...rows.keys()].every((k) => k.startsWith("acme/shop/"))).toBe(true);

    const p2 = cachedPort(countingPort().port, store);
    await p2.getPullRequest(mixed);
    await p2.listChangedFiles(mixed, info.headSha);
    expect(p2.skippedFiles(mixed)).toEqual(["bad\u27e8U+000A\u27e9name"]);
  });

  it("remembers not_found file reads so probes cost no GitHub request next time", async () => {
    const { store } = memoryStore();
    const first = countingPort();
    const p1 = cachedPort(first.port, store);
    const info = await p1.getPullRequest(ref);
    await expect(p1.getFileContent(ref, "CODEOWNERS", info.headSha)).rejects.toMatchObject({
      code: "not_found",
    });
    const second = countingPort();
    const p2 = cachedPort(second.port, store);
    await p2.getPullRequest(ref);
    await expect(p2.getFileContent(ref, "CODEOWNERS", info.headSha)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(second.calls).toEqual(["getPullRequest"]);
  });

  it("does not cache other file errors", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort({
      getFileContent: () => Promise.reject(new GitHubError("network")),
    });
    const port = cachedPort(c.port, store);
    const info = await port.getPullRequest(ref);
    await expect(port.getFileContent(ref, "a.ts", info.headSha)).rejects.toMatchObject({
      code: "network",
    });
    expect(rows.size).toBe(0);
  });

  it("never caches not_found for local refusals (unsafe path or non-SHA ref)", async () => {
    const { store, rows } = memoryStore();
    const c = countingPort();
    const port = cachedPort(c.port, store);
    const info = await port.getPullRequest(ref);
    await expect(port.getFileContent(ref, "../x", info.headSha)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(port.getFileContent(ref, "a.ts", "main")).rejects.toMatchObject({
      code: "not_found",
    });
    expect(rows.size).toBe(0);
  });

  it("expires a remembered not_found after 10 minutes while content keeps the long TTL", async () => {
    let t = new Date("2026-01-01T00:00:00Z");
    const { store } = memoryStore(() => t);
    const opts = { now: () => t };
    const c1 = countingPort();
    const p1 = cachedPort(c1.port, store, opts);
    const info = await p1.getPullRequest(ref);
    await expect(p1.getFileContent(ref, "missing.ts", info.headSha)).rejects.toBeDefined();
    await p1.getFileContent(ref, "a.ts", info.headSha);

    t = new Date(t.getTime() + 11 * 60 * 1000);
    const c2 = countingPort();
    const p2 = cachedPort(c2.port, store, opts);
    await p2.getPullRequest(ref);
    await expect(p2.getFileContent(ref, "missing.ts", info.headSha)).rejects.toBeDefined();
    await p2.getFileContent(ref, "a.ts", info.headSha);
    expect(c2.calls).toEqual(["getPullRequest", "getFileContent"]);
  });
});
