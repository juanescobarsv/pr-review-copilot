/**
 * Sandbox sync (T17, ADR-011, ADR-020). MANUAL, never run in CI:
 * `GITHUB_TOKEN=... pnpm --filter @prc/evals evals:sandbox-sync [--create] [--dry-run]`.
 *
 * Pushes the dataset's base service to the PRIVATE sandbox repo, opens every `sandbox`-flagged
 * case as a pull request and writes `evals/dataset/v1/sandbox-map.json` (case id -> real PR number).
 *
 * Safety rules, each covered by a unit test with a fake client:
 *  - the target is fixed to `DEFAULT_FIXTURE_REPO`; there is no flag to point it elsewhere;
 *  - a repo is only created with `--create`, always `private: true`, and its visibility is
 *    verified from the API response;
 *  - an existing repo that is not private stops the run before any write;
 *  - only `base/`, `head/` (through `loadFixtureDir`) and `case.json` are read from the dataset;
 *  - history is never rewritten: refs are only created or fast-forwarded, and reruns reuse
 *    branches and open PRs;
 *  - `--dry-run` performs read-only calls and writes nothing, not even the map file.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { DEFAULT_FIXTURE_REPO, loadFixtureDir } from "@prc/mcp-server/github/fs";
import { CaseId } from "@prc/shared";
import { DEFAULT_DATASET_VERSION, loadDataset } from "./dataset.js";

export const SANDBOX_MAP_FILE = "sandbox-map.json";

/** Prefix of the commit that seeds the base service; its presence on main makes reruns skip seeding. */
export const SEED_MESSAGE_PREFIX = "chore(sandbox): seed order-service base";

const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

/** `sandbox-map.json`: read by the posting flow to find the sandbox PR of a sample case. */
export const SandboxMap = z.object({
  version: z.string(),
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  baseBranch: z.string(),
  prs: z.array(
    z.object({
      caseId: CaseId,
      number: z.number().int().positive(),
      url: z.string().url(),
      headRef: z.string(),
    }),
  ),
});
export type SandboxMap = z.infer<typeof SandboxMap>;

export class SandboxSyncError extends Error {}

export interface RepoInfo {
  private: boolean;
  defaultBranch: string;
  fullName: string;
}
export interface BranchInfo {
  commitSha: string;
  treeSha: string;
  message: string;
}
export interface TreeFile {
  path: string;
  /** `null` deletes the file relative to `baseTreeSha`. */
  content: string | null;
}
export interface PrInfo {
  number: number;
  url: string;
}

/** Narrow port over the GitHub API; the CLI wires it to Octokit, tests use a fake. */
export interface SandboxClient {
  getRepo(): Promise<RepoInfo | null>;
  /** Creates the repo; implementations must create it private. */
  createRepo(): Promise<RepoInfo>;
  getBranch(name: string): Promise<BranchInfo | null>;
  commit(input: {
    parentSha: string;
    baseTreeSha?: string;
    files: TreeFile[];
    message: string;
  }): Promise<BranchInfo>;
  createBranch(name: string, commitSha: string): Promise<void>;
  /** Fast-forward only. */
  fastForwardBranch(name: string, commitSha: string): Promise<void>;
  findOpenPr(headRef: string): Promise<PrInfo | null>;
  createPr(input: { title: string; body: string; head: string; base: string }): Promise<PrInfo>;
}

export interface SyncOptions {
  create: boolean;
  dryRun: boolean;
  version?: string;
  /** Dataset root override (tests). */
  root?: string;
  /** Where `sandbox-map.json` goes; defaults to the dataset directory. */
  mapDir?: string;
}

export interface SyncResult {
  repo: string;
  actions: string[];
  map: SandboxMap | null;
}

/** Content of the head files that differ from base, plus deletions. */
function diffFiles(base: Map<string, string>, head: Map<string, string>): TreeFile[] {
  const out: TreeFile[] = [];
  for (const [path, content] of head) if (base.get(path) !== content) out.push({ path, content });
  for (const path of base.keys()) if (!head.has(path)) out.push({ path, content: null });
  return out;
}

export async function syncSandbox(client: SandboxClient, opts: SyncOptions): Promise<SyncResult> {
  const version = opts.version ?? DEFAULT_DATASET_VERSION;
  const { owner, repo: repoName } = DEFAULT_FIXTURE_REPO;
  const slug = `${owner}/${repoName}`;
  const actions: string[] = [];

  const dataset = await loadDataset({
    version,
    ...(opts.root !== undefined ? { root: opts.root } : {}),
  });
  if (!dataset.manifest.complete) throw new SandboxSyncError("dataset.json is not complete");
  const cases = dataset.cases.filter((c) => c.flags.sandbox);
  if (cases.length === 0) throw new SandboxSyncError("the dataset has no sandbox cases");

  let repo = await client.getRepo();
  if (repo === null) {
    if (!opts.create) {
      throw new SandboxSyncError(
        `${slug} does not exist; rerun with --create to create it (private)`,
      );
    }
    actions.push(`create private repo ${slug}`);
    if (opts.dryRun) {
      actions.push("seed base service on the default branch");
      for (const c of cases) actions.push(`open PR for ${c.id}`);
      return { repo: slug, actions, map: null };
    }
    repo = await client.createRepo();
  }
  if (!repo.private) {
    throw new SandboxSyncError(`${slug} is not private; refusing to push anything to it`);
  }
  const baseBranch = repo.defaultBranch;

  let main = await client.getBranch(baseBranch);
  if (main === null) throw new SandboxSyncError(`${slug} has no ${baseBranch} branch`);

  const fixtures = new Map<string, Awaited<ReturnType<typeof loadFixtureDir>>>();
  for (const c of cases) {
    fixtures.set(c.id, await loadFixtureDir(dataset.dir, c.id, DEFAULT_FIXTURE_REPO));
  }
  const baseFiles = [...fixtures.values()][0]?.base ?? new Map<string, string>();

  const seed = `${SEED_MESSAGE_PREFIX} (dataset ${version})`;
  if (main.message.startsWith(SEED_MESSAGE_PREFIX)) {
    actions.push(`reuse seeded ${baseBranch}`);
  } else if (opts.dryRun) {
    actions.push(`seed base service on ${baseBranch}`);
  } else {
    const seeded = await client.commit({
      parentSha: main.commitSha,
      files: [...baseFiles].map(([path, content]) => ({ path, content })),
      message: seed,
    });
    await client.fastForwardBranch(baseBranch, seeded.commitSha);
    main = seeded;
    actions.push(`seed base service on ${baseBranch}`);
  }

  const prs: SandboxMap["prs"] = [];
  for (const c of cases) {
    const fixture = fixtures.get(c.id);
    if (!fixture) throw new SandboxSyncError(`case ${c.id} was not loaded`);
    const headRef = c.pr.headRef ?? `eval/${c.id}`;
    if (!BRANCH_NAME.test(headRef) || headRef.includes("..")) {
      throw new SandboxSyncError(`case ${c.id} has an unusable headRef`);
    }
    const existing = await client.findOpenPr(headRef);
    if (existing) {
      actions.push(`reuse PR #${existing.number} for ${c.id}`);
      prs.push({ caseId: c.id, number: existing.number, url: existing.url, headRef });
      continue;
    }
    if (opts.dryRun) {
      actions.push(`open PR for ${c.id}`);
      continue;
    }
    if ((await client.getBranch(headRef)) === null) {
      const commit = await client.commit({
        parentSha: main.commitSha,
        baseTreeSha: main.treeSha,
        files: diffFiles(fixture.base, fixture.head),
        message: `${c.pr.title}\n\nEval case ${c.id}`,
      });
      await client.createBranch(headRef, commit.commitSha);
    }
    const pr = await client.createPr({
      title: c.pr.title,
      body: c.pr.body ?? "",
      head: headRef,
      base: baseBranch,
    });
    actions.push(`open PR #${pr.number} for ${c.id}`);
    prs.push({ caseId: c.id, number: pr.number, url: pr.url, headRef });
  }

  if (opts.dryRun) return { repo: slug, actions, map: null };
  const map: SandboxMap = SandboxMap.parse({ version, repo: slug, baseBranch, prs });
  await writeFile(
    join(opts.mapDir ?? dataset.dir, SANDBOX_MAP_FILE),
    `${JSON.stringify(map, null, 2)}\n`,
  );
  return { repo: slug, actions, map };
}

/** The Octokit methods this script uses; a real `Octokit` satisfies it (cast at the call site). */
export interface OctokitLike {
  rest: {
    repos: {
      get(p: { owner: string; repo: string }): Promise<{ data: RepoData }>;
      createForAuthenticatedUser(p: {
        name: string;
        private: boolean;
        auto_init: boolean;
        description?: string;
      }): Promise<{ data: RepoData }>;
    };
    git: {
      getRef(p: { owner: string; repo: string; ref: string }): Promise<{
        data: { object: { sha: string } };
      }>;
      getCommit(p: { owner: string; repo: string; commit_sha: string }): Promise<{
        data: { sha: string; message: string; tree: { sha: string } };
      }>;
      createTree(p: {
        owner: string;
        repo: string;
        base_tree?: string;
        tree: Array<{
          path: string;
          mode: "100644";
          type: "blob";
          content?: string;
          sha?: null;
        }>;
      }): Promise<{ data: { sha: string } }>;
      createCommit(p: {
        owner: string;
        repo: string;
        message: string;
        tree: string;
        parents: string[];
      }): Promise<{ data: { sha: string; tree: { sha: string }; message: string } }>;
      createRef(p: { owner: string; repo: string; ref: string; sha: string }): Promise<unknown>;
      updateRef(p: {
        owner: string;
        repo: string;
        ref: string;
        sha: string;
        force: boolean;
      }): Promise<unknown>;
    };
    pulls: {
      list(p: {
        owner: string;
        repo: string;
        state: "open";
        head: string;
      }): Promise<{ data: Array<{ number: number; html_url: string }> }>;
      create(p: {
        owner: string;
        repo: string;
        title: string;
        body: string;
        head: string;
        base: string;
      }): Promise<{ data: { number: number; html_url: string } }>;
    };
  };
}
interface RepoData {
  private: boolean;
  default_branch: string;
  full_name: string;
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { status?: unknown }).status === 404;
}

/** Wires the port to Octokit (git data API; file contents go inline in the tree). */
export function octokitSandboxClient(octokit: OctokitLike): SandboxClient {
  const { owner, repo } = DEFAULT_FIXTURE_REPO;
  const slug = `${owner}/${repo}`;
  const toRepo = (d: RepoData): RepoInfo => ({
    private: d.private,
    defaultBranch: d.default_branch,
    fullName: d.full_name,
  });
  const branch = async (commitSha: string): Promise<BranchInfo> => {
    const { data } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: commitSha });
    return { commitSha: data.sha, treeSha: data.tree.sha, message: data.message };
  };
  return {
    async getRepo() {
      try {
        return toRepo((await octokit.rest.repos.get({ owner, repo })).data);
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
    async createRepo() {
      const { data } = await octokit.rest.repos.createForAuthenticatedUser({
        name: repo,
        private: true,
        auto_init: true,
        description: "Private sandbox PRs for the PR Review Copilot eval dataset",
      });
      if (!data.private || data.full_name.toLowerCase() !== slug.toLowerCase()) {
        throw new SandboxSyncError("the created repo is not the private sandbox repo; stopping");
      }
      return toRepo(data);
    },
    async getBranch(name) {
      try {
        const { data } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${name}` });
        return await branch(data.object.sha);
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
    async commit({ parentSha, baseTreeSha, files, message }) {
      const tree = await octokit.rest.git.createTree({
        owner,
        repo,
        ...(baseTreeSha !== undefined ? { base_tree: baseTreeSha } : {}),
        tree: files.map((f) =>
          f.content === null
            ? { path: f.path, mode: "100644" as const, type: "blob" as const, sha: null }
            : { path: f.path, mode: "100644" as const, type: "blob" as const, content: f.content },
        ),
      });
      const { data } = await octokit.rest.git.createCommit({
        owner,
        repo,
        message,
        tree: tree.data.sha,
        parents: [parentSha],
      });
      return { commitSha: data.sha, treeSha: data.tree.sha, message: data.message };
    },
    async createBranch(name, commitSha) {
      await octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${name}`, sha: commitSha });
    },
    async fastForwardBranch(name, commitSha) {
      await octokit.rest.git.updateRef({
        owner,
        repo,
        ref: `heads/${name}`,
        sha: commitSha,
        force: false,
      });
    },
    async findOpenPr(headRef) {
      const { data } = await octokit.rest.pulls.list({
        owner,
        repo,
        state: "open",
        head: `${owner}:${headRef}`,
      });
      const first = data[0];
      return first ? { number: first.number, url: first.html_url } : null;
    },
    async createPr({ title, body, head, base }) {
      const { data } = await octokit.rest.pulls.create({ owner, repo, title, body, head, base });
      return { number: data.number, url: data.html_url };
    },
  };
}

export function parseArgs(argv: readonly string[]): { create: boolean; dryRun: boolean } {
  const known = new Set(["--create", "--dry-run"]);
  for (const a of argv) {
    if (!known.has(a)) throw new SandboxSyncError(`unknown argument ${JSON.stringify(a)}`);
  }
  return { create: argv.includes("--create"), dryRun: argv.includes("--dry-run") };
}

/** CLI entry. Returns the exit code; `makeClient` is injectable so tests never touch the network. */
export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  makeClient: (token: string) => Promise<SandboxClient> = async (token) => {
    const { Octokit } = await import("octokit");
    return octokitSandboxClient(
      new Octokit({ auth: token, userAgent: "pr-review-copilot-evals" }) as unknown as OctokitLike,
    );
  },
  log: (line: string) => void = (line) => console.log(line),
): Promise<number> {
  try {
    const args = parseArgs(argv);
    const token = env.GITHUB_TOKEN;
    if (!token) throw new SandboxSyncError("GITHUB_TOKEN is not set");
    const result = await syncSandbox(await makeClient(token), args);
    log(`${args.dryRun ? "dry run: " : ""}${result.repo}`);
    for (const a of result.actions) log(`- ${a}`);
    if (result.map) log(`wrote ${SANDBOX_MAP_FILE} with ${result.map.prs.length} PRs`);
    return 0;
  } catch (err) {
    // Fixed text for anything but our own errors: API errors can echo request details.
    log(
      err instanceof SandboxSyncError
        ? `sandbox sync failed: ${err.message}`
        : "sandbox sync failed",
    );
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  });
}
