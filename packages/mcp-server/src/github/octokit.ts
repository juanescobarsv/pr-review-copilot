import type { Octokit } from "octokit";
import { z } from "zod";
import {
  ChangedFile,
  ChangedFileList,
  CommitAuthor,
  CommitAuthorList,
  ExistingReviewComment,
  ExistingReviewCommentList,
  FileContent,
  GITHUB_LIMITS,
  GitHubError,
  GitSha,
  MAX_PATCH_CHARS,
  PullRequestInfo,
  PullRequestRef,
  RepoPath,
  RepoTree,
  truncate,
  type GitHubReadPort,
} from "@prc/shared";

/** Requests one adapter instance (one run) may make before `request_budget_exceeded`. */
export const MAX_REQUESTS_PER_INSTANCE = 50;
const REQUEST_TIMEOUT_MS = 15_000;
const API_ORIGIN = "https://api.github.com";
const PER_PAGE = 100;
const MAX_SKIPPED = 500;

// Newlines and other C0/C1 controls, bidi overrides/isolates and marks, line/paragraph separators.
const HOSTILE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x2028, 0x2029],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  // Zero-width and invisible characters, BOM, and the Unicode tag block.
  [0x200b, 0x200b],
  [0x2060, 0x2060],
  [0xfeff, 0xfeff],
  [0xe0000, 0xe007f],
];

function isHostileChar(code: number): boolean {
  return HOSTILE_RANGES.some(([lo, hi]) => code >= lo && code <= hi);
}

/** True for repository paths that are safe to show to a model and to send back to GitHub. */
export function isSafeRepoPath(p: string): boolean {
  return (
    RepoPath.safeParse(p).success && ![...p].some((ch) => isHostileChar(ch.codePointAt(0) ?? 0))
  );
}

const OPEN = String.fromCodePoint(0x27e8);
const CLOSE = String.fromCodePoint(0x27e9);

/** Makes invisible and control characters visible, e.g. `a<U+202E>b` with angle brackets. */
export function escapeHostile(text: string): string {
  return [...text]
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return isHostileChar(code)
        ? `${OPEN}U+${code.toString(16).toUpperCase().padStart(4, "0")}${CLOSE}`
        : ch;
    })
    .join("");
}

/**
 * A fetch that only talks to the GitHub API origin (the token must never go elsewhere) and gives
 * every request a timeout.
 */
export function pinnedFetch(doFetch: typeof fetch, timeoutMs: number): typeof fetch {
  return ((input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let origin: string;
    try {
      origin = new URL(raw).origin;
    } catch {
      throw new GitHubError("forbidden");
    }
    if (origin !== API_ORIGIN) throw new GitHubError("forbidden");
    return doFetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  }) as typeof fetch;
}

/**
 * Hooks the client so it can only issue GET requests (the read adapter never writes) and stops
 * after `max` requests. Throws `GitHubError` before anything reaches the network.
 */
export function installReadGuards(octokit: Octokit, max: number): { count: () => number } {
  let count = 0;
  octokit.hook.before("request", (options) => {
    if (options.method.toUpperCase() !== "GET") throw new GitHubError("forbidden");
    if (count >= max) throw new GitHubError("request_budget_exceeded");
    count++;
  });
  return { count: () => count };
}

function resetIso(headers: Record<string, unknown>): string | undefined {
  const reset = Number(headers["x-ratelimit-reset"]);
  if (Number.isFinite(reset) && reset > 0) return new Date(reset * 1000).toISOString();
  const wait = Number(headers["retry-after"]);
  if (Number.isFinite(wait) && wait >= 0) return new Date(Date.now() + wait * 1000).toISOString();
  return undefined;
}

/** Maps any thrown value to a `GitHubError` with a fixed message; upstream text is never copied. */
export function mapGitHubError(err: unknown): GitHubError {
  if (err instanceof GitHubError) return err;
  if (err instanceof z.ZodError || err instanceof RangeError)
    return new GitHubError("unprocessable");
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status !== "number") return new GitHubError("network");
  const headers = ((err as { response?: { headers?: unknown } }).response?.headers ?? {}) as Record<
    string,
    unknown
  >;
  if (status === 429) return new GitHubError("rate_limited", { resetAt: resetIso(headers) });
  if (status === 403 || status === 401 || status === 451) {
    const limited = String(headers["x-ratelimit-remaining"]) === "0" || "retry-after" in headers;
    if (status === 403 && limited) {
      return new GitHubError("rate_limited", { resetAt: resetIso(headers) });
    }
    return new GitHubError("forbidden");
  }
  if (status === 404) return new GitHubError("not_found");
  if (status >= 500) return new GitHubError("network");
  return new GitHubError("unprocessable");
}

const login = z.object({ login: z.string(), type: z.string().optional() });
const PullRaw = z.object({
  title: z.string(),
  body: z.string().nullable(),
  labels: z.array(z.object({ name: z.string() })),
  state: z.enum(["open", "closed"]),
  merged: z.boolean().optional(),
  draft: z.boolean().optional(),
  user: login.nullable(),
  head: z.object({ sha: z.string(), ref: z.string() }),
  base: z.object({ sha: z.string(), ref: z.string(), repo: z.object({ private: z.boolean() }) }),
  html_url: z.string(),
  changed_files: z.number(),
  additions: z.number(),
  deletions: z.number(),
  commits: z.number(),
});
const FileRaw = z.object({
  filename: z.string(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changes: z.number(),
  patch: z.string().optional(),
  previous_filename: z.string().optional(),
});
const TreeRaw = z.object({
  tree: z.array(
    z.object({ path: z.string(), type: z.string(), sha: z.string(), size: z.number().optional() }),
  ),
  truncated: z.boolean(),
});
const ContentRaw = z.object({
  type: z.string(),
  sha: z.string(),
  size: z.number(),
  encoding: z.string().optional(),
  content: z.string().optional(),
});
const CommentRaw = z.object({
  id: z.number(),
  path: z.string(),
  line: z.number().nullable().optional(),
  user: login.nullable(),
  body: z.string(),
  created_at: z.string(),
});
const CommitRaw = z.object({
  author: z.object({ login: z.string() }).nullable().optional(),
  commit: z.object({ author: z.object({ name: z.string() }).nullable().optional() }),
});

export interface OctokitReadAdapterOptions {
  /** Optional: without it only public repositories are readable (low rate limit). */
  token?: string;
  /** Test seam: the HTTP layer. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  maxRequests?: number;
  /** Per-request timeout; default 15 s. */
  timeoutMs?: number;
}

const keyOf = (pr: PullRequestRef): string => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new GitHubError("unprocessable");
  return r.data;
}

/** Read-only `GitHubReadPort` over the GitHub REST API. One instance serves one run. */
export class OctokitReadAdapter implements GitHubReadPort {
  // Private fields: the token must not show up in util.inspect or JSON.stringify of the adapter.
  readonly #opts: OctokitReadAdapterOptions;
  #client: Promise<Octokit> | undefined;
  #count = (): number => 0;
  readonly #heads = new Map<string, string>();
  readonly #pulls = new Map<string, Promise<PullRequestInfo>>();
  readonly #skipped = new Map<string, string[]>();

  constructor(opts: OctokitReadAdapterOptions = {}) {
    this.#opts = { ...opts };
  }

  get requestCount(): number {
    return this.#count();
  }

  toJSON(): string {
    return "OctokitReadAdapter";
  }

  /**
   * Loaded on first use with a dynamic `import()`: `octokit` is ESM-only, and a static import
   * would break CommonJS consumers of `./github` (the `tsx` seed script) that never read GitHub.
   */
  async #octokit(): Promise<Octokit> {
    this.#client ??= (async () => {
      const { Octokit } = await import("octokit");
      const noop = (): void => {};
      const octokit = new Octokit({
        ...(this.#opts.token ? { auth: this.#opts.token } : {}),
        userAgent: "pr-review-copilot",
        // No baseUrl override. Plugins would sleep and retry; the run's own limits decide.
        throttle: { enabled: false },
        retry: { enabled: false },
        log: { debug: noop, info: noop, warn: noop, error: noop },
        request: {
          // @octokit/request reads its logger (deprecation warnings) from here.
          log: { debug: noop, info: noop, warn: noop, error: noop },
          fetch: pinnedFetch(
            this.#opts.fetch ?? globalThis.fetch,
            this.#opts.timeoutMs ?? REQUEST_TIMEOUT_MS,
          ),
        },
      });
      const guards = installReadGuards(
        octokit,
        this.#opts.maxRequests ?? MAX_REQUESTS_PER_INSTANCE,
      );
      this.#count = guards.count;
      return octokit;
    })();
    return this.#client;
  }

  /** File names left out of the PR (hostile or invalid), as seen by `listChangedFiles`. */
  skippedFiles(pr: PullRequestRef): string[] {
    return [...(this.#skipped.get(keyOf(pr)) ?? [])];
  }

  private async get(route: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      const res = await (await this.#octokit()).request(route, params);
      return res.data;
    } catch (err) {
      throw mapGitHubError(err);
    }
  }

  private requireHead(pr: PullRequestRef, headSha: string): void {
    if (!GitSha.safeParse(headSha).success) throw new GitHubError("not_found");
    const known = this.#heads.get(keyOf(pr));
    if (known !== undefined && known !== headSha) throw new GitHubError("not_found");
  }

  private async fetchPull(pr: PullRequestRef): Promise<PullRequestInfo> {
    const raw = parse(
      PullRaw,
      await this.get("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
        owner: pr.owner,
        repo: pr.repo,
        pull_number: pr.number,
      }),
    );
    const info = parse(PullRequestInfo, {
      title: truncate(raw.title, GITHUB_LIMITS.prTitle),
      body: raw.body === null ? null : truncate(raw.body, GITHUB_LIMITS.prBody),
      labels: raw.labels.slice(0, GITHUB_LIMITS.labels).map((l) => truncate(l.name, 100)),
      state: raw.merged ? "merged" : raw.state,
      draft: raw.draft ?? false,
      author: raw.user ? truncate(raw.user.login, 100) : null,
      headSha: raw.head.sha,
      baseSha: raw.base.sha,
      headRef: truncate(raw.head.ref, 255),
      baseRef: truncate(raw.base.ref, 255),
      // Visibility of the base repository: that is where a review would be posted.
      repoPrivate: raw.base.repo.private,
      htmlUrl: raw.html_url,
      changedFiles: raw.changed_files,
      additions: raw.additions,
      deletions: raw.deletions,
      commits: raw.commits,
    });
    this.#heads.set(keyOf(pr), info.headSha);
    return info;
  }

  /**
   * The first result is reused for the life of this instance (one run). T24's post-time check
   * must use a fresh instance (a new port), never this one.
   */
  private doGetPullRequest(pr: PullRequestRef): Promise<PullRequestInfo> {
    const k = keyOf(pr);
    let p = this.#pulls.get(k);
    if (!p) {
      p = this.fetchPull(pr);
      this.#pulls.set(k, p);
      p.catch(() => this.#pulls.delete(k));
    }
    return p;
  }

  private async doListChangedFiles(pr: PullRequestRef, headSha: string): Promise<ChangedFile[]> {
    this.requireHead(pr, headSha);
    const files: ChangedFile[] = [];
    const skipped: string[] = [];
    let patchChars = 0;
    for (let page = 1; ; page++) {
      const raws = parse(
        z.array(FileRaw),
        await this.get("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
          owner: pr.owner,
          repo: pr.repo,
          pull_number: pr.number,
          per_page: PER_PAGE,
          page,
        }),
      );
      for (const f of raws) {
        const status = ChangedFile.shape.status.safeParse(f.status);
        const unsafe =
          !isSafeRepoPath(f.filename) ||
          (f.previous_filename !== undefined && !isSafeRepoPath(f.previous_filename));
        if (unsafe || !status.success || files.length >= GITHUB_LIMITS.files) {
          skipped.push(f.filename);
          continue;
        }
        const patch = f.patch;
        const fits =
          patch !== undefined &&
          patch.length > 0 &&
          patch.length <= MAX_PATCH_CHARS &&
          patchChars + patch.length <= GITHUB_LIMITS.totalPatchChars;
        if (fits) patchChars += patch.length;
        files.push(
          ChangedFile.parse({
            filename: f.filename,
            status: status.data,
            additions: f.additions,
            deletions: f.deletions,
            changes: f.changes,
            ...(fits ? { patch } : {}),
            ...(f.previous_filename !== undefined ? { previousFilename: f.previous_filename } : {}),
          }),
        );
      }
      // GitHub lists at most 3000 files; stop early once the limit is reached.
      if (raws.length < PER_PAGE || files.length >= GITHUB_LIMITS.files) break;
    }
    // The head may have moved while pages were read: never return (or cache) mixed data.
    const current = await this.fetchPull(pr);
    if (current.headSha !== headSha) throw new GitHubError("not_found");
    // Names are untrusted: bounded count and length, shown escaped, never interpreted.
    this.#skipped.set(
      keyOf(pr),
      skipped.slice(0, MAX_SKIPPED).map((s) => truncate(escapeHostile(s), 300)),
    );
    return parse(ChangedFileList, files);
  }

  private async doGetTree(pr: PullRequestRef, headSha: string): Promise<RepoTree> {
    this.requireHead(pr, headSha);
    const raw = parse(
      TreeRaw,
      await this.get("GET /repos/{owner}/{repo}/git/trees/{tree_sha}", {
        owner: pr.owner,
        repo: pr.repo,
        tree_sha: headSha,
        recursive: "1",
      }),
    );
    const safe = raw.tree.filter(
      (e) => isSafeRepoPath(e.path) && ["blob", "tree", "commit"].includes(e.type),
    );
    const entries = safe.slice(0, GITHUB_LIMITS.treeEntries);
    return parse(RepoTree, {
      entries,
      // Hostile or unknown entries that were dropped also make the listing incomplete.
      truncated: raw.truncated || safe.length < raw.tree.length || safe.length > entries.length,
    });
  }

  private async doGetFileContent(
    pr: PullRequestRef,
    path: string,
    sha: string,
  ): Promise<FileContent> {
    // A `contents/../..` read would leave the repository while carrying the server token.
    if (!isSafeRepoPath(path) || !GitSha.safeParse(sha).success) {
      throw new GitHubError("not_found");
    }
    const data = await this.get("GET /repos/{owner}/{repo}/contents/{+path}", {
      owner: pr.owner,
      repo: pr.repo,
      // Per-segment encoding: `{+path}` keeps `/` and leaves existing %XX alone, so `?`, `#`
      // and `%` in a file name stay data.
      path: path.split("/").map(encodeURIComponent).join("/"),
      ref: sha,
    });
    if (Array.isArray(data)) throw new GitHubError("not_found");
    const raw = parse(ContentRaw, data);
    if (raw.type !== "file") throw new GitHubError("not_found");
    // Files over 1 MB come back without content: reported as truncated and empty.
    const hasBody = raw.encoding === "base64" && raw.content !== undefined;
    const bytes = hasBody ? Buffer.from(raw.content ?? "", "base64") : Buffer.alloc(0);
    let decoded: string | null;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      decoded = null;
    }
    const binary = decoded === null || decoded.includes("\0");
    const text = binary ? "" : (decoded ?? "");
    const cut = truncate(text, GITHUB_LIMITS.fileContent);
    return parse(FileContent, {
      path,
      sha: raw.sha,
      size: raw.size,
      content: cut,
      truncated: cut !== text || (!hasBody && raw.size > 0),
      binary,
    });
  }

  private async doListReviewComments(
    pr: PullRequestRef,
    headSha: string,
  ): Promise<ExistingReviewComment[]> {
    this.requireHead(pr, headSha);
    const out: unknown[] = [];
    for (let page = 1; out.length < GITHUB_LIMITS.comments; page++) {
      const raws = parse(
        z.array(CommentRaw),
        await this.get("GET /repos/{owner}/{repo}/pulls/{pull_number}/comments", {
          owner: pr.owner,
          repo: pr.repo,
          pull_number: pr.number,
          per_page: PER_PAGE,
          page,
        }),
      );
      for (const c of raws) {
        if (!isSafeRepoPath(c.path)) continue;
        out.push({
          id: c.id,
          path: c.path,
          line: c.line && c.line > 0 ? c.line : null,
          author: c.user ? truncate(c.user.login, 100) : null,
          authorIsBot: c.user?.type === "Bot",
          body: truncate(c.body, GITHUB_LIMITS.commentBody),
          createdAt: truncate(c.created_at, 64),
        });
      }
      if (raws.length < PER_PAGE) break;
    }
    return parse(ExistingReviewCommentList, out.slice(0, GITHUB_LIMITS.comments));
  }

  private async doListCommitAuthors(
    pr: PullRequestRef,
    headSha: string,
    path?: string,
  ): Promise<CommitAuthor[]> {
    this.requireHead(pr, headSha);
    if (path !== undefined && !isSafeRepoPath(path)) throw new GitHubError("not_found");
    const commits: z.infer<typeof CommitRaw>[] = [];
    // A PR lists at most 250 commits (3 pages); a path history is sampled from its first page.
    const pages = path === undefined ? 3 : 1;
    for (let page = 1; page <= pages; page++) {
      const base = { owner: pr.owner, repo: pr.repo, per_page: PER_PAGE, page };
      const raws = parse(
        z.array(CommitRaw),
        path === undefined
          ? await this.get("GET /repos/{owner}/{repo}/pulls/{pull_number}/commits", {
              ...base,
              pull_number: pr.number,
            })
          : await this.get("GET /repos/{owner}/{repo}/commits", { ...base, sha: headSha, path }),
      );
      commits.push(...raws);
      if (raws.length < PER_PAGE) break;
    }
    const byAuthor = new Map<string, { login: string | null; name: string; commits: number }>();
    for (const c of commits) {
      const lg = c.author?.login ? truncate(c.author.login, 100) : null;
      const name = truncate(c.commit.author?.name ?? lg ?? "unknown", 200);
      const k = lg !== null ? `l:${lg.toLowerCase()}` : `n:${name}`;
      const cur = byAuthor.get(k);
      if (cur) cur.commits++;
      else byAuthor.set(k, { login: lg, name, commits: 1 });
    }
    const sorted = [...byAuthor.values()]
      .sort((a, b) => b.commits - a.commits)
      .slice(0, GITHUB_LIMITS.authors);
    return parse(CommitAuthorList, sorted);
  }

  async #run<T>(pr: PullRequestRef, fn: () => Promise<T>): Promise<T> {
    try {
      if (!PullRequestRef.safeParse(pr).success) throw new GitHubError("not_found");
      return await fn();
    } catch (err) {
      throw mapGitHubError(err);
    }
  }

  getPullRequest(pr: PullRequestRef): Promise<PullRequestInfo> {
    return this.#run(pr, () => this.doGetPullRequest(pr));
  }
  listChangedFiles(pr: PullRequestRef, headSha: string): Promise<ChangedFile[]> {
    return this.#run(pr, () => this.doListChangedFiles(pr, headSha));
  }
  getTree(pr: PullRequestRef, headSha: string): Promise<RepoTree> {
    return this.#run(pr, () => this.doGetTree(pr, headSha));
  }
  getFileContent(pr: PullRequestRef, path: string, sha: string): Promise<FileContent> {
    return this.#run(pr, () => this.doGetFileContent(pr, path, sha));
  }
  listReviewComments(pr: PullRequestRef, headSha: string): Promise<ExistingReviewComment[]> {
    return this.#run(pr, () => this.doListReviewComments(pr, headSha));
  }
  listCommitAuthors(pr: PullRequestRef, headSha: string, path?: string): Promise<CommitAuthor[]> {
    return this.#run(pr, () => this.doListCommitAuthors(pr, headSha, path));
  }
}
