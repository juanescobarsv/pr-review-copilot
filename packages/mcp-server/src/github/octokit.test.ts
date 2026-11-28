import { inspect } from "node:util";
import { Octokit } from "octokit";
import { GITHUB_LIMITS, GitHubError, MAX_PATCH_CHARS, type PullRequestRef } from "@prc/shared";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_REQUESTS_PER_INSTANCE,
  OctokitReadAdapter,
  escapeHostile,
  pinnedFetch,
  installReadGuards,
  isSafeRepoPath,
  mapGitHubError,
} from "./octokit.js";

async function failure(p: Promise<unknown>): Promise<GitHubError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof GitHubError) return e;
    throw e;
  }
  throw new Error("expected a GitHubError");
}

const pr: PullRequestRef = { owner: "acme", repo: "shop", number: 7 };
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);

interface Call {
  method: string;
  path: string;
  search: URLSearchParams;
  auth: string | null;
}
type Reply = { status?: number; headers?: Record<string, string>; body?: unknown };
type Handler = (c: Call) => Reply | undefined;

/** The HTTP layer: no network. Unhandled requests answer 404. */
function fakeFetch(handler: Handler) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const u = new URL(req.url);
    const call: Call = {
      method: req.method,
      path: u.pathname,
      search: u.searchParams,
      auth: req.headers.get("authorization"),
    };
    calls.push(call);
    const r = handler(call) ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json", ...r.headers },
    });
  }) as typeof fetch;
  return { fn, calls };
}

const pull = (over: Record<string, unknown> = {}) => ({
  title: "Add coupons",
  body: null,
  labels: [{ name: "bug" }],
  state: "open",
  merged: false,
  draft: false,
  user: { login: "alice", type: "User" },
  head: { sha: HEAD, ref: "feature" },
  base: { sha: BASE, ref: "main", repo: { private: false } },
  html_url: "https://github.com/acme/shop/pull/7",
  changed_files: 2,
  additions: 3,
  deletions: 1,
  commits: 2,
  ...over,
});

const file = (over: Record<string, unknown> = {}) => ({
  filename: "src/a.ts",
  status: "modified",
  additions: 1,
  deletions: 0,
  changes: 1,
  patch: "@@ -1 +1,2 @@\n a\n+b",
  ...over,
});

const PULL_PATH = "/repos/acme/shop/pulls/7";

function adapter(handler: Handler, opts: { token?: string; maxRequests?: number } = {}) {
  const f = fakeFetch(handler);
  return { a: new OctokitReadAdapter({ ...opts, fetch: f.fn }), calls: f.calls };
}

describe("OctokitReadAdapter.getPullRequest", () => {
  it("parses a PR, keeps a null body, maps merged and uses the base repo visibility", async () => {
    const { a, calls } = adapter((c) =>
      c.path === PULL_PATH
        ? {
            body: pull({
              state: "closed",
              merged: true,
              base: { ...pull().base, repo: { private: true } },
            }),
          }
        : undefined,
    );
    const info = await a.getPullRequest(pr);
    expect(info).toMatchObject({
      title: "Add coupons",
      body: null,
      state: "merged",
      repoPrivate: true,
      headSha: HEAD,
      baseSha: BASE,
      author: "alice",
      labels: ["bug"],
    });
    expect(calls).toHaveLength(1);
  });

  it("works without a token and sends the token as a header when set", async () => {
    const h: Handler = (c) => (c.path === PULL_PATH ? { body: pull() } : undefined);
    const anon = adapter(h);
    await anon.a.getPullRequest(pr);
    expect(anon.calls[0]?.auth).toBeNull();
    const authed = adapter(h, { token: "ghp_test123" });
    await authed.a.getPullRequest(pr);
    expect(authed.calls[0]?.auth).toBe("token ghp_test123");
  });

  it("truncates a long title and body to the limits", async () => {
    const { a } = adapter(() => ({
      body: pull({ title: "t".repeat(1000), body: "b".repeat(GITHUB_LIMITS.prBody + 500) }),
    }));
    const info = await a.getPullRequest(pr);
    expect(info.title.length).toBe(GITHUB_LIMITS.prTitle);
    expect(info.body?.length).toBe(GITHUB_LIMITS.prBody);
  });

  it("rejects a malformed response as unprocessable", async () => {
    const { a } = adapter(() => ({ body: pull({ html_url: "https://evil.example/x" }) }));
    await expect(a.getPullRequest(pr)).rejects.toMatchObject({ code: "unprocessable" });
  });
});

describe("OctokitReadAdapter.listChangedFiles", () => {
  const withPull =
    (files: Handler): Handler =>
    (c) =>
      c.path === PULL_PATH ? { body: pull() } : files(c);

  it("skips hostile names instead of failing and reports them", async () => {
    const hostile = [
      "evil\nname.ts",
      "bidi\u202egnp.ts",
      `${"d/".repeat(600)}x.ts`,
      "../escape.ts",
      "/abs.ts",
      "a/./b.ts",
    ];
    const { a } = adapter(
      withPull((c) =>
        c.path === `${PULL_PATH}/files`
          ? { body: [file(), ...hostile.map((filename) => file({ filename }))] }
          : undefined,
      ),
    );
    const info = await a.getPullRequest(pr);
    const files = await a.listChangedFiles(pr, info.headSha);
    expect(files.map((f) => f.filename)).toEqual(["src/a.ts"]);
    expect(a.skippedFiles(pr)).toHaveLength(hostile.length);
  });

  it("skips renames whose previous name is hostile and unknown statuses", async () => {
    const { a } = adapter(
      withPull(() => ({
        body: [
          file({ filename: "ok.ts", status: "renamed", previous_filename: "x\ny.ts" }),
          file({ filename: "weird.ts", status: "teleported" }),
          file({ filename: "fine.ts", status: "renamed", previous_filename: "old.ts" }),
        ],
      })),
    );
    const files = await a.listChangedFiles(pr, HEAD);
    expect(files.map((f) => f.filename)).toEqual(["fine.ts"]);
    expect(files[0]?.previousFilename).toBe("old.ts");
  });

  it("drops oversize patches and enforces the total patch budget", async () => {
    const big = "x".repeat(MAX_PATCH_CHARS);
    const count = Math.floor(GITHUB_LIMITS.totalPatchChars / MAX_PATCH_CHARS) + 1;
    const raws = [
      file({ filename: "huge.ts", patch: "y".repeat(MAX_PATCH_CHARS + 1) }),
      ...Array.from({ length: count }, (_, i) => file({ filename: `f${i}.ts`, patch: big })),
    ];
    const { a } = adapter(withPull(() => ({ body: raws })));
    const files = await a.listChangedFiles(pr, HEAD);
    expect(files.find((f) => f.filename === "huge.ts")?.patch).toBeUndefined();
    const withPatch = files.filter((f) => f.patch !== undefined);
    expect(withPatch).toHaveLength(count - 1);
    expect(withPatch.reduce((n, f) => n + (f.patch?.length ?? 0), 0)).toBeLessThanOrEqual(
      GITHUB_LIMITS.totalPatchChars,
    );
  });

  it("paginates until a short page", async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => file({ filename: `p1/${i}.ts` }));
    const { a, calls } = adapter(
      withPull((c) =>
        c.path === `${PULL_PATH}/files`
          ? { body: c.search.get("page") === "1" ? page1 : [file({ filename: "p2/last.ts" })] }
          : undefined,
      ),
    );
    const files = await a.listChangedFiles(pr, HEAD);
    expect(files).toHaveLength(101);
    expect(calls.filter((c) => c.path.endsWith("/files"))).toHaveLength(2);
  });

  it("refuses a head SHA that differs from the one the PR reported", async () => {
    const { a, calls } = adapter(withPull(() => ({ body: [] })));
    await a.getPullRequest(pr);
    await expect(a.listChangedFiles(pr, "c".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    expect(calls).toHaveLength(1);
  });
});

describe("OctokitReadAdapter.getFileContent", () => {
  const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
  const content = (over: Record<string, unknown> = {}) => ({
    type: "file",
    sha: "d".repeat(40),
    size: 5,
    encoding: "base64",
    content: b64("hello"),
    ...over,
  });

  it.each(["../../other/repo", "/etc/passwd", "a/../b", "./a", "a\nb", ""])(
    "refuses %j with no request",
    async (path) => {
      const { a, calls } = adapter(() => ({ body: content() }));
      await expect(a.getFileContent(pr, path, HEAD)).rejects.toMatchObject({ code: "not_found" });
      expect(calls).toHaveLength(0);
    },
  );

  it("refuses a ref that is not a full SHA", async () => {
    const { a, calls } = adapter(() => ({ body: content() }));
    await expect(a.getFileContent(pr, "a.ts", "main")).rejects.toMatchObject({ code: "not_found" });
    expect(calls).toHaveLength(0);
  });

  it("decodes text and keeps slashes in the path and the SHA as ref", async () => {
    const { a, calls } = adapter(() => ({ body: content() }));
    const f = await a.getFileContent(pr, "src/deep/a.ts", HEAD);
    expect(f).toMatchObject({ content: "hello", binary: false, truncated: false, size: 5 });
    expect(calls[0]?.path).toBe("/repos/acme/shop/contents/src/deep/a.ts");
    expect(calls[0]?.search.get("ref")).toBe(HEAD);
  });

  it("encodes special characters in file names so they cannot alter the URL", async () => {
    const { a, calls } = adapter(() => ({ body: content() }));
    await a.getFileContent(pr, "dir/a b?x#y%2e.ts", HEAD);
    expect(calls[0]?.path).toBe("/repos/acme/shop/contents/dir/a%20b%3Fx%23y%252e.ts");
    expect(calls[0]?.search.get("ref")).toBe(HEAD);
  });

  it("marks NUL and invalid UTF-8 as binary with empty content", async () => {
    for (const bytes of [Buffer.from([104, 0, 105]), Buffer.from([0xff, 0xfe, 0xfd])]) {
      const { a } = adapter(() => ({ body: content({ content: b64(bytes) }) }));
      const f = await a.getFileContent(pr, "a.bin", HEAD);
      expect(f).toMatchObject({ binary: true, content: "" });
    }
  });

  it("truncates to the content limit and reports files GitHub returned without a body", async () => {
    const long = "z".repeat(GITHUB_LIMITS.fileContent + 10);
    const a1 = adapter(() => ({ body: content({ content: b64(long), size: long.length }) }));
    const f1 = await a1.a.getFileContent(pr, "a.ts", HEAD);
    expect(f1.content.length).toBe(GITHUB_LIMITS.fileContent);
    expect(f1.truncated).toBe(true);
    const a2 = adapter(() => ({
      body: content({ content: "", encoding: "none", size: 2_000_000 }),
    }));
    expect(await a2.a.getFileContent(pr, "big.ts", HEAD)).toMatchObject({
      content: "",
      truncated: true,
    });
  });

  it("answers not_found for directories", async () => {
    const { a } = adapter(() => ({ body: content({ type: "dir" }) }));
    await expect(a.getFileContent(pr, "src", HEAD)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("OctokitReadAdapter other reads", () => {
  it("lists the tree, dropping hostile paths and propagating truncation", async () => {
    const { a, calls } = adapter(() => ({
      body: {
        truncated: true,
        tree: [
          { path: "a.ts", type: "blob", sha: "e".repeat(40), size: 3 },
          { path: "d", type: "tree", sha: "f".repeat(40) },
          { path: "bad\nname", type: "blob", sha: "e".repeat(40) },
          { path: "x", type: "weird", sha: "e".repeat(40) },
        ],
      },
    }));
    const t = await a.getTree(pr, HEAD);
    expect(t.entries.map((e) => e.path)).toEqual(["a.ts", "d"]);
    expect(t.truncated).toBe(true);
    expect(calls[0]?.path).toBe(`/repos/acme/shop/git/trees/${HEAD}`);
  });

  it("lists review comments with bot flag, null lines and skipped hostile paths", async () => {
    const mk = (over: Record<string, unknown>) => ({
      id: 1,
      path: "a.ts",
      line: 4,
      user: { login: "dependabot[bot]", type: "Bot" },
      body: "x".repeat(GITHUB_LIMITS.commentBody + 5),
      created_at: "2026-01-01T00:00:00Z",
      ...over,
    });
    const { a } = adapter(() => ({
      body: [mk({}), mk({ id: 2, line: null, user: null }), mk({ id: 3, path: "a\nb" })],
    }));
    const cs = await a.listReviewComments(pr, HEAD);
    expect(cs.map((c) => c.id)).toEqual([1, 2]);
    expect(cs[0]).toMatchObject({ authorIsBot: true, author: "dependabot[bot]" });
    expect(cs[0]?.body.length).toBe(GITHUB_LIMITS.commentBody);
    expect(cs[1]).toMatchObject({ line: null, author: null, authorIsBot: false });
  });

  it("aggregates commit authors for the PR and for a path", async () => {
    const commit = (login: string | null, name: string) => ({
      author: login === null ? null : { login },
      commit: { author: { name } },
    });
    const { a, calls } = adapter((c) =>
      c.path.endsWith("/commits")
        ? {
            body: [
              commit("alice", "Alice"),
              commit("bob", "Bob"),
              commit("alice", "Alice"),
              commit(null, "Eve"),
            ],
          }
        : undefined,
    );
    const all = await a.listCommitAuthors(pr, HEAD);
    expect(all[0]).toEqual({ login: "alice", name: "Alice", commits: 2 });
    expect(all).toHaveLength(3);
    await a.listCommitAuthors(pr, HEAD, "src/a.ts");
    const last = calls.at(-1);
    expect(last?.path).toBe("/repos/acme/shop/commits");
    expect(last?.search.get("path")).toBe("src/a.ts");
    expect(last?.search.get("sha")).toBe(HEAD);
    await expect(a.listCommitAuthors(pr, HEAD, "../x")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("error mapping", () => {
  const status = (s: number, headers: Record<string, string> = {}): Promise<GitHubError> =>
    failure(
      adapter(() => ({
        status: s,
        headers,
        body: { message: "SECRET upstream text ghp_leak" },
      })).a.getPullRequest(pr),
    );

  it.each([
    [404, "not_found"],
    [401, "forbidden"],
    [403, "forbidden"],
    [422, "unprocessable"],
    [409, "unprocessable"],
    [500, "network"],
    [502, "network"],
  ])("maps HTTP %i to %s with the fixed message", async (s, code) => {
    const err = await status(s);
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.code).toBe(code);
    expect(err.message).not.toContain("SECRET");
  });

  it("maps primary and secondary rate limits to rate_limited with an ISO resetAt", async () => {
    const reset = 1_900_000_000;
    const e1 = await status(403, {
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(reset),
    });
    expect(e1).toMatchObject({
      code: "rate_limited",
      resetAt: new Date(reset * 1000).toISOString(),
    });
    const e2 = await status(429, { "retry-after": "30" });
    expect(e2.code).toBe("rate_limited");
    expect(Date.parse(e2.resetAt ?? "")).toBeGreaterThan(Date.now());
    const e3 = await status(403, { "retry-after": "10" });
    expect(e3.code).toBe("rate_limited");
  });

  it("maps a network failure to network", async () => {
    const a = new OctokitReadAdapter({
      fetch: (() =>
        Promise.reject(new TypeError("fetch failed: ECONNRESET ghp_leak"))) as typeof fetch,
    });
    const err = await failure(a.getPullRequest(pr));
    expect(err.code).toBe("network");
    expect(err.message).not.toContain("ghp_leak");
  });

  it("maps unknown throwables to network", () => {
    expect(mapGitHubError(new Error("boom")).code).toBe("network");
    expect(mapGitHubError(null).code).toBe("network");
  });
});

describe("request guards", () => {
  it("refuses any non-GET request before it reaches the network", async () => {
    const f = fakeFetch(() => ({ body: {} }));
    const octokit = new Octokit({ request: { fetch: f.fn } });
    installReadGuards(octokit, 25);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      await expect(
        octokit.request(`${method} /repos/{owner}/{repo}/issues`, { owner: "a", repo: "b" }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(f.calls).toHaveLength(0);
  });

  it("throws request_budget_exceeded after the per-instance budget", async () => {
    const { a, calls } = adapter(() => ({
      body: { type: "file", sha: "d".repeat(40), size: 0, encoding: "base64", content: "" },
    }));
    for (let i = 0; i < MAX_REQUESTS_PER_INSTANCE; i++)
      await a.getFileContent(pr, `f${i}.ts`, HEAD);
    await expect(a.getFileContent(pr, "one-more.ts", HEAD)).rejects.toMatchObject({
      code: "request_budget_exceeded",
    });
    expect(calls).toHaveLength(MAX_REQUESTS_PER_INSTANCE);
    expect(a.requestCount).toBe(MAX_REQUESTS_PER_INSTANCE);
  });

  it("does not follow GitHub's own retry plugins: a 403 rate limit is returned once", async () => {
    const { a, calls } = adapter(() => ({
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1900000000" },
    }));
    await expect(a.getPullRequest(pr)).rejects.toMatchObject({ code: "rate_limited" });
    expect(calls).toHaveLength(1);
  });
});

describe("isSafeRepoPath", () => {
  it.each(["src/a.ts", "a b/c.md", "ünï.ts"])("accepts %j", (p) => {
    expect(isSafeRepoPath(p)).toBe(true);
  });
  it.each([
    "a\nb",
    "a\rb",
    "a\0b",
    "x\u202ey",
    "x\u2066y",
    "z\u200bz",
    "w\u2060w",
    "\ufeffbom",
    "tag\u{e0041}",
    "/abs",
    "a/../b",
    "a".repeat(1025),
  ])("rejects %j", (p) => {
    expect(isSafeRepoPath(p)).toBe(false);
  });
});

describe("hardening", () => {
  const pullHandler: Handler = (c) => (c.path === PULL_PATH ? { body: pull() } : undefined);

  it("budget is 50 per instance", () => {
    expect(MAX_REQUESTS_PER_INSTANCE).toBe(50);
  });

  it("reuses the first getPullRequest result within one instance", async () => {
    const { a, calls } = adapter(pullHandler);
    const x = await a.getPullRequest(pr);
    const y = await a.getPullRequest(pr);
    expect(y).toEqual(x);
    expect(calls).toHaveLength(1);
  });

  it("does not remember a failed getPullRequest", async () => {
    let n = 0;
    const { a, calls } = adapter((c) =>
      c.path === PULL_PATH ? (n++ === 0 ? { status: 500 } : { body: pull() }) : undefined,
    );
    await expect(a.getPullRequest(pr)).rejects.toMatchObject({ code: "network" });
    await expect(a.getPullRequest(pr)).resolves.toBeDefined();
    expect(calls).toHaveLength(2);
  });

  it("keeps the token out of util.inspect and JSON.stringify", async () => {
    const { a } = adapter(pullHandler, { token: "ghp_supersecret" });
    await a.getPullRequest(pr);
    expect(inspect(a, { depth: 6, showHidden: true })).not.toContain("supersecret");
    expect(JSON.stringify(a)).not.toContain("supersecret");
  });

  it("pins the origin to api.github.com and times requests out", async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    const f = pinnedFetch(
      ((_u: unknown, init?: RequestInit) => {
        seen.push(init?.signal);
        return Promise.resolve(new Response("{}"));
      }) as typeof fetch,
      1000,
    );
    await f("https://api.github.com/repos/a/b");
    expect(seen[0]).toBeInstanceOf(AbortSignal);
    for (const bad of [
      "https://evil.example/repos",
      "http://api.github.com/x",
      "https://api.github.com.evil.example/x",
      "https://uploads.github.com/x",
      "not a url",
    ]) {
      expect(() => f(bad)).toThrowError(expect.objectContaining({ code: "forbidden" }));
    }
    expect(seen).toHaveLength(1);
  });

  it("aborts a request after the timeout and reports network", async () => {
    const a = new OctokitReadAdapter({
      timeoutMs: 20,
      fetch: ((_u: unknown, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener("abort", () => rej(new DOMException("t", "TimeoutError")));
        })) as typeof fetch,
    });
    await expect(failure(a.getPullRequest(pr))).resolves.toMatchObject({ code: "network" });
  });

  it("validates the pull request reference with no request", async () => {
    const { a, calls } = adapter(pullHandler);
    for (const bad of [
      { owner: "..", repo: "shop", number: 1 },
      { owner: "acme", repo: "shop", number: 0 },
      { owner: "a/b", repo: "shop", number: 1.5 },
    ]) {
      await expect(a.getPullRequest(bad)).rejects.toMatchObject({ code: "not_found" });
    }
    expect(calls).toHaveLength(0);
  });

  it("maps RangeError and Zod failures to unprocessable", () => {
    expect(mapGitHubError(new RangeError("Invalid string length")).code).toBe("unprocessable");
  });

  it("returns not_found for a directory listing", async () => {
    const { a } = adapter(() => ({ body: [{ type: "file", name: "x" }] }));
    await expect(a.getFileContent(pr, "src", HEAD)).rejects.toMatchObject({ code: "not_found" });
  });

  it("fails when the head moved while the file list was read", async () => {
    let pulls = 0;
    const { a } = adapter((c) => {
      if (c.path === PULL_PATH) {
        pulls++;
        return { body: pull(pulls > 1 ? { head: { sha: "c".repeat(40), ref: "f" } } : {}) };
      }
      return c.path.endsWith("/files") ? { body: [file()] } : undefined;
    });
    const info = await a.getPullRequest(pr);
    await expect(a.listChangedFiles(pr, info.headSha)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("stops listing at 3000 files", async () => {
    const { a, calls } = adapter((c) => {
      if (c.path === PULL_PATH) return { body: pull() };
      if (!c.path.endsWith("/files")) return undefined;
      const page = Number(c.search.get("page"));
      return {
        body: Array.from({ length: 100 }, (_, i) =>
          file({ filename: `p${page}/${i}.ts`, patch: undefined }),
        ),
      };
    });
    const files = await a.listChangedFiles(pr, HEAD);
    expect(files).toHaveLength(GITHUB_LIMITS.files);
    expect(calls.filter((c) => c.path.endsWith("/files"))).toHaveLength(30);
  });

  it("reads at most three pages of PR commits", async () => {
    const { a, calls } = adapter((c) =>
      c.path.endsWith("/commits")
        ? {
            body: Array.from({ length: 100 }, (_, i) => ({
              author: { login: `u${c.search.get("page")}-${i}` },
              commit: { author: { name: "n" } },
            })),
          }
        : undefined,
    );
    const authors = await a.listCommitAuthors(pr, HEAD);
    expect(authors).toHaveLength(250);
    expect(calls.filter((c) => c.path.endsWith("/commits"))).toHaveLength(3);
  });

  it("escapes hostile characters in skipped names", async () => {
    const { a } = adapter((c) =>
      c.path === PULL_PATH
        ? { body: pull() }
        : { body: [file({ filename: "x\u202ey\nz\u200b" }), file()] },
    );
    await a.listChangedFiles(pr, HEAD);
    const [name] = a.skippedFiles(pr);
    expect(name).toContain("U+202E");
    expect(name).toContain("U+000A");
    expect(name).toContain("U+200B");
    expect(isSafeRepoPath(name ?? "")).toBe(true);
    expect(escapeHostile("plain")).toBe("plain");
  });

  it("prints nothing for a deprecation header", async () => {
    const spies = (["warn", "info", "error", "log", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      const { a } = adapter((c) =>
        c.path === PULL_PATH
          ? {
              body: pull(),
              headers: {
                deprecation: "true",
                sunset: "Wed, 01 Jan 2031 00:00:00 GMT",
                link: '<https://docs.github.com/x>; rel="deprecation"; type="text/html"',
              },
            }
          : undefined,
      );
      await a.getPullRequest(pr);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it("marks the tree truncated when hostile entries were dropped", async () => {
    const { a } = adapter(() => ({
      body: {
        truncated: false,
        tree: [
          { path: "ok.ts", type: "blob", sha: "e".repeat(40) },
          { path: "bad\nname", type: "blob", sha: "e".repeat(40) },
        ],
      },
    }));
    expect(await a.getTree(pr, HEAD)).toMatchObject({ truncated: true });
  });
});
