import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  main,
  octokitSandboxClient,
  parseArgs,
  SANDBOX_MAP_FILE,
  SandboxMap,
  SEED_MESSAGE_PREFIX,
  syncSandbox,
  type BranchInfo,
  type OctokitLike,
  type PrInfo,
  type RepoInfo,
  type SandboxClient,
  type TreeFile,
} from "./sandbox-sync.js";

const SANDBOX_CASES = [
  "coupon-redemption",
  "order-cancellation",
  "order-pagination",
  "order-refunds",
  "low-stock-endpoint",
  "customer-order-stats",
];

/** In-memory GitHub: records every call so tests can assert reads versus writes. */
class FakeClient implements SandboxClient {
  repo: RepoInfo | null;
  readonly branches = new Map<string, BranchInfo>();
  readonly commits = new Map<
    string,
    { parentSha: string; files: TreeFile[]; baseTreeSha?: string }
  >();
  readonly prs = new Map<string, PrInfo>();
  readonly calls: string[] = [];
  private n = 0;

  constructor(repo: RepoInfo | null = null) {
    this.repo = repo;
    if (repo) this.branches.set(repo.defaultBranch, this.make("Initial commit"));
  }

  private make(message: string): BranchInfo {
    this.n += 1;
    return { commitSha: `commit-${this.n}`, treeSha: `tree-${this.n}`, message };
  }

  get writes(): string[] {
    return this.calls.filter((c) => !c.startsWith("get") && !c.startsWith("find"));
  }

  async getRepo() {
    this.calls.push("getRepo");
    return this.repo;
  }
  async createRepo() {
    this.calls.push("createRepo");
    this.repo = { private: true, defaultBranch: "main", fullName: "juanescobarsv/prc-sandbox" };
    this.branches.set("main", this.make("Initial commit"));
    return this.repo;
  }
  async getBranch(name: string) {
    this.calls.push(`getBranch ${name}`);
    return this.branches.get(name) ?? null;
  }
  async commit(input: {
    parentSha: string;
    baseTreeSha?: string;
    files: TreeFile[];
    message: string;
  }) {
    this.calls.push("commit");
    const made = this.make(input.message);
    this.commits.set(made.commitSha, {
      parentSha: input.parentSha,
      files: input.files,
      ...(input.baseTreeSha !== undefined ? { baseTreeSha: input.baseTreeSha } : {}),
    });
    return made;
  }
  async createBranch(name: string, commitSha: string) {
    this.calls.push(`createBranch ${name}`);
    const found = [...this.commits.keys()].includes(commitSha);
    if (!found) throw new Error("unknown commit");
    this.branches.set(name, { commitSha, treeSha: `tree-of-${commitSha}`, message: "head" });
  }
  async fastForwardBranch(name: string, commitSha: string) {
    this.calls.push(`fastForwardBranch ${name}`);
    this.branches.set(name, {
      commitSha,
      treeSha: `tree-of-${commitSha}`,
      message: SEED_MESSAGE_PREFIX,
    });
  }
  async findOpenPr(headRef: string) {
    this.calls.push(`findOpenPr ${headRef}`);
    return this.prs.get(headRef) ?? null;
  }
  async createPr(input: { title: string; body: string; head: string; base: string }) {
    this.calls.push(`createPr ${input.head}`);
    const pr = {
      number: this.prs.size + 1,
      url: `https://github.com/juanescobarsv/prc-sandbox/pull/${this.prs.size + 1}`,
    };
    this.prs.set(input.head, pr);
    return pr;
  }
}

const privateRepo: RepoInfo = {
  private: true,
  defaultBranch: "main",
  fullName: "juanescobarsv/prc-sandbox",
};

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "sandbox-sync-"));
  dirs.push(d);
  return d;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("syncSandbox", () => {
  it("creates the private repo, seeds base, opens the 6 sandbox PRs and writes the map", async () => {
    const client = new FakeClient();
    const mapDir = await tmp();
    const res = await syncSandbox(client, { create: true, dryRun: false, mapDir });

    expect(client.calls.filter((c) => c === "createRepo")).toHaveLength(1);
    expect(client.prs.size).toBe(6);
    expect(res.map?.prs.map((p) => p.caseId)).toEqual(SANDBOX_CASES);

    const saved = SandboxMap.parse(
      JSON.parse(await readFile(join(mapDir, SANDBOX_MAP_FILE), "utf8")),
    );
    expect(saved).toEqual(res.map);
    expect(saved.repo).toBe("juanescobarsv/prc-sandbox");

    // The seed commit holds the whole base service; PR commits only the changed files on top of main.
    const [seed] = [...client.commits.values()];
    expect(seed?.baseTreeSha).toBeUndefined();
    expect(seed?.files.map((f) => f.path)).toContain("src/orders/service.ts");
    expect(seed?.files.length).toBeGreaterThan(12);
    const coupon = [...client.commits.values()].find((c) =>
      c.files.some((f) => f.path === "src/coupons/service.ts"),
    );
    expect(coupon?.baseTreeSha).toBeDefined();
    expect(coupon?.files.length).toBeLessThan(10);
    expect(coupon?.files.map((f) => f.path)).not.toContain("src/db.ts");
  });

  it("refuses to create a missing repo without --create and writes nothing", async () => {
    const client = new FakeClient(null);
    await expect(syncSandbox(client, { create: false, dryRun: false })).rejects.toThrow(/--create/);
    expect(client.writes).toEqual([]);
  });

  it("stops before any write when the existing repo is not private", async () => {
    const client = new FakeClient({ ...privateRepo, private: false });
    const mapDir = await tmp();
    await expect(syncSandbox(client, { create: true, dryRun: false, mapDir })).rejects.toThrow(
      /not private/,
    );
    expect(client.writes).toEqual([]);
    expect(await readdir(mapDir)).toEqual([]);
  });

  it("is idempotent: a rerun reuses the seed, branches and open PRs", async () => {
    const client = new FakeClient();
    const mapDir = await tmp();
    const first = await syncSandbox(client, { create: true, dryRun: false, mapDir });
    const writesAfterFirst = client.writes.length;
    const second = await syncSandbox(client, { create: true, dryRun: false, mapDir });
    expect(client.writes.length).toBe(writesAfterFirst);
    expect(second.map).toEqual(first.map);
    expect(second.actions.filter((a) => a.startsWith("reuse PR"))).toHaveLength(6);
  });

  it("dry run only reads and writes no map file", async () => {
    const client = new FakeClient(privateRepo);
    const mapDir = await tmp();
    const res = await syncSandbox(client, { create: false, dryRun: true, mapDir });
    expect(client.writes).toEqual([]);
    expect(res.map).toBeNull();
    expect(res.actions.filter((a) => a.startsWith("open PR"))).toHaveLength(6);
    expect(await readdir(mapDir)).toEqual([]);
  });

  it("dry run with a missing repo and --create plans the creation without calling it", async () => {
    const client = new FakeClient(null);
    const res = await syncSandbox(client, { create: true, dryRun: true });
    expect(client.calls).toEqual(["getRepo"]);
    expect(res.actions[0]).toContain("create private repo juanescobarsv/prc-sandbox");
  });
});

describe("parseArgs and main", () => {
  it("parses the two flags and rejects anything else", () => {
    expect(parseArgs([])).toEqual({ create: false, dryRun: false });
    expect(parseArgs(["--create", "--dry-run"])).toEqual({ create: true, dryRun: true });
    expect(() => parseArgs(["--repo=other/place"])).toThrow(/unknown argument/);
  });

  it("exits 1 without GITHUB_TOKEN and never builds a client", async () => {
    const makeClient = vi.fn();
    const lines: string[] = [];
    const code = await main([], {}, makeClient, (l) => lines.push(l));
    expect(code).toBe(1);
    expect(makeClient).not.toHaveBeenCalled();
    expect(lines.join("\n")).toContain("GITHUB_TOKEN is not set");
  });

  it("does not print raw error text from the client and never prints the token", async () => {
    const token = ["fake", "token", "value"].join("-");
    const lines: string[] = [];
    const code = await main(
      ["--dry-run"],
      { GITHUB_TOKEN: token },
      async () => {
        throw new Error(`request failed for ${token}`);
      },
      (l) => lines.push(l),
    );
    expect(code).toBe(1);
    expect(lines).toEqual(["sandbox sync failed"]);
  });

  it("runs a dry run through the injected client", async () => {
    const lines: string[] = [];
    const client = new FakeClient(privateRepo);
    const code = await main(
      ["--dry-run"],
      { GITHUB_TOKEN: "x" },
      async () => client,
      (l) => lines.push(l),
    );
    expect(code).toBe(0);
    expect(lines[0]).toBe("dry run: juanescobarsv/prc-sandbox");
    expect(client.writes).toEqual([]);
  });
});

describe("octokitSandboxClient", () => {
  const repoData = {
    private: true,
    default_branch: "main",
    full_name: "juanescobarsv/prc-sandbox",
  };

  function mockOctokit(over: { repoData?: typeof repoData } = {}) {
    const notFound = Object.assign(new Error("Not Found"), { status: 404 });
    const rest = {
      repos: {
        get: vi.fn(async () => {
          throw notFound;
        }),
        createForAuthenticatedUser: vi.fn(async () => ({ data: over.repoData ?? repoData })),
      },
      git: {
        getRef: vi.fn(async () => ({ data: { object: { sha: "c1" } } })),
        getCommit: vi.fn(async () => ({ data: { sha: "c1", message: "m", tree: { sha: "t1" } } })),
        createTree: vi.fn(async () => ({ data: { sha: "t2" } })),
        createCommit: vi.fn(async () => ({
          data: { sha: "c2", tree: { sha: "t2" }, message: "m" },
        })),
        createRef: vi.fn(async () => ({})),
        updateRef: vi.fn(async () => ({})),
      },
      pulls: {
        list: vi.fn(async () => ({ data: [] as Array<{ number: number; html_url: string }> })),
        create: vi.fn(async () => ({
          data: { number: 3, html_url: "https://github.com/x/y/pull/3" },
        })),
      },
    };
    return { rest, client: octokitSandboxClient({ rest } as unknown as OctokitLike) };
  }

  it("treats 404 as a missing repo or branch and rethrows other errors", async () => {
    const { rest, client } = mockOctokit();
    expect(await client.getRepo()).toBeNull();
    rest.git.getRef.mockRejectedValueOnce(Object.assign(new Error("Not Found"), { status: 404 }));
    expect(await client.getBranch("nope")).toBeNull();
    rest.repos.get.mockRejectedValueOnce(Object.assign(new Error("Boom"), { status: 500 }));
    await expect(client.getRepo()).rejects.toThrow("Boom");
  });

  it("creates the repo private and aborts if GitHub reports otherwise", async () => {
    const ok = mockOctokit();
    await ok.client.createRepo();
    expect(ok.rest.repos.createForAuthenticatedUser).toHaveBeenCalledWith(
      expect.objectContaining({ name: "prc-sandbox", private: true, auto_init: true }),
    );
    const bad = mockOctokit({ repoData: { ...repoData, private: false } });
    await expect(bad.client.createRepo()).rejects.toThrow(/not the private sandbox repo/);
  });

  it("sends file contents inline, deletions as null sha, and a single parent", async () => {
    const { rest, client } = mockOctokit();
    const made = await client.commit({
      parentSha: "c1",
      baseTreeSha: "t1",
      files: [
        { path: "a.ts", content: "x" },
        { path: "gone.ts", content: null },
      ],
      message: "msg",
    });
    expect(made).toEqual({ commitSha: "c2", treeSha: "t2", message: "m" });
    expect(rest.git.createTree).toHaveBeenCalledWith({
      owner: "juanescobarsv",
      repo: "prc-sandbox",
      base_tree: "t1",
      tree: [
        { path: "a.ts", mode: "100644", type: "blob", content: "x" },
        { path: "gone.ts", mode: "100644", type: "blob", sha: null },
      ],
    });
    expect(rest.git.createCommit).toHaveBeenCalledWith(
      expect.objectContaining({ parents: ["c1"], tree: "t2" }),
    );
  });

  it("only fast-forwards, finds PRs by owner:branch and opens them in the sandbox repo", async () => {
    const { rest, client } = mockOctokit();
    await client.fastForwardBranch("main", "c2");
    expect(rest.git.updateRef).toHaveBeenCalledWith(expect.objectContaining({ force: false }));
    await client.createBranch("feat/x", "c2");
    expect(rest.git.createRef).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "refs/heads/feat/x", sha: "c2" }),
    );
    expect(await client.findOpenPr("feat/x")).toBeNull();
    expect(rest.pulls.list).toHaveBeenCalledWith(
      expect.objectContaining({ head: "juanescobarsv:feat/x", state: "open" }),
    );
    expect(await client.createPr({ title: "t", body: "b", head: "feat/x", base: "main" })).toEqual({
      number: 3,
      url: "https://github.com/x/y/pull/3",
    });
  });
});
