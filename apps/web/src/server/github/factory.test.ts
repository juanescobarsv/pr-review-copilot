import { Secret, type PullRequestRef } from "@prc/shared";
import type { CacheEntry, GitHubCacheStore } from "@prc/mcp-server/github";
import { describe, expect, it } from "vitest";
import { getSample } from "../samples";
import { getGitHubReadPort, type GitHubPortDeps } from "./factory";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const pub: PullRequestRef = { owner: "octo", repo: "open", number: 3 };
const priv: PullRequestRef = { owner: "acme", repo: "secret", number: 4 };

function memoryStore(): GitHubCacheStore & { rows: Map<string, CacheEntry> } {
  const rows = new Map<string, CacheEntry>();
  return {
    rows,
    async get(o, r, h, k) {
      return rows.get(`${o}/${r}/${h}/${k}`);
    },
    async set(o, r, h, k, value) {
      rows.set(`${o}/${r}/${h}/${k}`, { value, fetchedAt: new Date() });
    },
  };
}

/** Fake GitHub at the HTTP layer; `privateRepos` answers `private: true`. */
function fakeGitHub(privateRepos: string[] = []) {
  const calls: { path: string; auth: string | null }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    const u = new URL(req.url);
    calls.push({ path: u.pathname, auth: req.headers.get("authorization") });
    const m = /^\/repos\/([^/]+)\/([^/]+)\/(.*)$/.exec(u.pathname);
    let body: unknown = { message: "Not Found" };
    let status = 404;
    if (m) {
      const [, owner, repo, rest] = m;
      status = 200;
      if (rest !== undefined && /^pulls\/\d+$/.test(rest)) {
        body = {
          title: "T",
          body: null,
          labels: [],
          state: "open",
          user: { login: "alice" },
          head: { sha: HEAD, ref: "f" },
          base: {
            sha: BASE,
            ref: "main",
            repo: { private: privateRepos.includes(`${owner}/${repo}`.toLowerCase()) },
          },
          html_url: `https://github.com/${owner}/${repo}/pull/1`,
          changed_files: 1,
          additions: 1,
          deletions: 0,
          commits: 1,
        };
      } else if (rest?.endsWith("/files")) {
        body = [
          {
            filename: "a.ts",
            status: "added",
            additions: 1,
            deletions: 0,
            changes: 1,
            patch: "@@ -0,0 +1 @@\n+a",
          },
          {
            filename: "evil\u202e\nname.ts",
            status: "added",
            additions: 1,
            deletions: 0,
            changes: 1,
          },
        ];
      } else {
        status = 404;
      }
    }
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fn, calls };
}

const env = (over: Partial<NonNullable<GitHubPortDeps["env"]>> = {}) => ({
  GITHUB_ADAPTER: "octokit" as const,
  GITHUB_TOKEN: undefined,
  GITHUB_POST_ALLOWLIST: [] as string[],
  ...over,
});

describe("getGitHubReadPort", () => {
  it("returns the fixture adapter for a sample, without touching GitHub or the store", async () => {
    const sample = getSample("coupon-redemption");
    if (!sample) throw new Error("missing sample");
    const gh = fakeGitHub();
    const store = memoryStore();
    const port = getGitHubReadPort(
      { ref: sample.ref, sampleId: sample.id },
      { env: env(), store, fetch: gh.fn },
    );
    const info = await port.getPullRequest(sample.ref);
    expect(info.headSha).toBe(sample.headSha);
    await port.listChangedFiles(sample.ref, info.headSha);
    expect(gh.calls).toHaveLength(0);
    expect(store.rows.size).toBe(0);
  });

  it("rejects an unknown sample id as not_found", () => {
    expect(() => getGitHubReadPort({ ref: pub, sampleId: "nope" }, { env: env() })).toThrowError(
      expect.objectContaining({ code: "not_found" }),
    );
  });

  it("uses the fixture adapter for GITHUB_ADAPTER=fixture, even for a pasted URL", async () => {
    const gh = fakeGitHub();
    const port = getGitHubReadPort(
      { ref: pub },
      { env: env({ GITHUB_ADAPTER: "fixture" }), fetch: gh.fn },
    );
    await expect(port.getPullRequest(pub)).rejects.toMatchObject({ code: "not_found" });
    const sample = getSample("coupon-redemption");
    if (!sample) throw new Error("missing sample");
    await expect(port.getPullRequest(sample.ref)).resolves.toMatchObject({
      headSha: sample.headSha,
    });
    expect(gh.calls).toHaveLength(0);
  });

  it("reads public repos without a token and caches by head SHA", async () => {
    const store = memoryStore();
    const run = async () => {
      const gh = fakeGitHub();
      const port = getGitHubReadPort({ ref: pub }, { env: env(), store, fetch: gh.fn });
      const info = await port.getPullRequest(pub);
      await port.listChangedFiles(pub, info.headSha);
      return gh.calls;
    };
    const first = await run();
    expect(first.map((c) => c.auth)).toEqual([null, null, null]);
    // pulls, files, and the head re-check after listing.
    expect(first).toHaveLength(3);
    const second = await run();
    expect(second.map((c) => c.path)).toEqual(["/repos/octo/open/pulls/3"]);
  });

  it("passes the token only when GITHUB_TOKEN is set", async () => {
    const gh = fakeGitHub();
    const port = getGitHubReadPort(
      { ref: pub },
      { env: env({ GITHUB_TOKEN: new Secret("ghp_abc") }), store: memoryStore(), fetch: gh.fn },
    );
    await port.getPullRequest(pub);
    expect(gh.calls[0]?.auth).toBe("token ghp_abc");
  });

  it("rejects a private repo outside the allowlist as forbidden before any other read or cache use", async () => {
    const gh = fakeGitHub(["acme/secret"]);
    const store = memoryStore();
    store.rows.set(`acme/secret/${HEAD}/files`, {
      value: [{ filename: "leak.ts", status: "added", additions: 1, deletions: 0, changes: 1 }],
      fetchedAt: new Date(),
    });
    const port = getGitHubReadPort({ ref: priv }, { env: env(), store, fetch: gh.fn });
    await expect(port.getPullRequest(priv)).rejects.toMatchObject({ code: "forbidden" });
    await expect(port.listChangedFiles(priv, HEAD)).rejects.toMatchObject({ code: "forbidden" });
    await expect(port.getFileContent(priv, "a.ts", HEAD)).rejects.toMatchObject({
      code: "forbidden",
    });
    // Only the one visibility check went to GitHub; the cached rows were never served.
    expect(gh.calls.map((c) => c.path)).toEqual(["/repos/acme/secret/pulls/4"]);
  });

  it("serves an allowlisted private repo (case-insensitive)", async () => {
    const gh = fakeGitHub(["acme/secret"]);
    const port = getGitHubReadPort(
      { ref: priv },
      { env: env({ GITHUB_POST_ALLOWLIST: ["acme/secret"] }), store: memoryStore(), fetch: gh.fn },
    );
    const info = await port.getPullRequest(priv);
    expect(info.repoPrivate).toBe(true);
    await expect(port.listChangedFiles(priv, info.headSha)).resolves.toHaveLength(1);
  });

  it("matches the allowlist case-insensitively", async () => {
    const mixed: PullRequestRef = { owner: "Acme", repo: "Secret", number: 4 };
    const gh = fakeGitHub(["acme/secret"]);
    const port = getGitHubReadPort(
      { ref: mixed },
      { env: env({ GITHUB_POST_ALLOWLIST: ["acme/secret"] }), store: memoryStore(), fetch: gh.fn },
    );
    await expect(port.getPullRequest(mixed)).resolves.toMatchObject({ repoPrivate: true });
  });

  it("exposes escaped skipped file names through the port, also on a cache hit", async () => {
    const store = memoryStore();
    const run = async () => {
      const gh = fakeGitHub();
      const port = getGitHubReadPort({ ref: pub }, { env: env(), store, fetch: gh.fn });
      const info = await port.getPullRequest(pub);
      const files = await port.listChangedFiles(pub, info.headSha);
      return { files, skipped: port.skippedFiles(pub), calls: gh.calls };
    };
    const first = await run();
    expect(first.files.map((f) => f.filename)).toEqual(["a.ts"]);
    expect(first.skipped).toHaveLength(1);
    expect(first.skipped[0]).toContain("U+202E");
    expect(first.skipped[0]).toContain("U+000A");
    const second = await run();
    expect(second.calls).toHaveLength(1);
    expect(second.skipped).toEqual(first.skipped);
  });

  it("exposes skippedFiles for fixture ports as well", async () => {
    const sample = getSample("coupon-redemption");
    if (!sample) throw new Error("missing sample");
    const port = getGitHubReadPort({ ref: sample.ref, sampleId: sample.id }, { env: env() });
    expect(port.skippedFiles(sample.ref)).toEqual([]);
    expect(port.skippedFiles({ ...sample.ref, number: 999 })).toEqual([]);
  });
});
