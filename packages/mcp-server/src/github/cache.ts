import { z } from "zod";
import {
  ChangedFileList,
  CommitAuthorList,
  ExistingReviewCommentList,
  FileContent,
  GitHubError,
  GitSha,
  RepoTree,
  type GitHubReadPort,
  type PullRequestInfo,
  type PullRequestRef,
} from "@prc/shared";

import { isSafeRepoPath } from "./octokit.js";

export interface CacheEntry {
  value: unknown;
  fetchedAt: Date;
}

/**
 * Persistent store behind `cachedPort` (the web app backs it with the `github_cache` table).
 * Implementations are best effort: errors are swallowed by `cachedPort` and count as a miss.
 */
export interface GitHubCacheStore {
  get(owner: string, repo: string, headSha: string, key: string): Promise<CacheEntry | undefined>;
  set(owner: string, repo: string, headSha: string, key: string, value: unknown): Promise<void>;
}

export interface CachedPortOptions {
  now?: () => Date;
  /** Entries older than this are ignored. Default 24 h. */
  ttlMs?: number;
  /** Review comments change without a new commit, so they expire sooner. Default 10 min. */
  commentsTtlMs?: number;
  /** Remembered "not found" file reads expire sooner. Default 10 min. */
  notFoundTtlMs?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const keyOf = (pr: PullRequestRef): string => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();

/** A read port that also reports the file names it left out of the PR (already escaped). */
export type SkippingReadPort = GitHubReadPort & { skippedFiles(pr: PullRequestRef): string[] };

const FilesEntry = z.object({
  files: ChangedFileList,
  skipped: z.array(z.string().max(300)).max(500),
});
/** A remembered "not found": probe-style reads (CODEOWNERS candidates) must not cost budget. */
const NotFoundEntry = z.object({ notFound: z.literal(true) });
const FileEntry = z.union([FileContent, NotFoundEntry]);

/**
 * Wraps a read port with a cache keyed by owner, repo, head SHA and call key. Keys for reads that
 * belong to one pull request carry its number (two PRs can share a head SHA); the file list also
 * carries the base SHA.
 *
 * - `getPullRequest` always goes to GitHub: it is the access and visibility check, and it tells the
 *   caller the current head SHA. It also gates the cache: the first cached read of a pull request
 *   by this instance verifies access through it, because the table holds private-repo content and
 *   a hit must never be served to someone GitHub would refuse.
 * - Values read from the store are re-parsed with the shared Zod schemas; invalid ones are misses.
 * - Owner and repo are lower-cased in store keys (GitHub names are case-insensitive).
 */
export function cachedPort(
  port: GitHubReadPort & { skippedFiles?(pr: PullRequestRef): string[] },
  store: GitHubCacheStore,
  opts: CachedPortOptions = {},
): SkippingReadPort {
  const now = opts.now ?? (() => new Date());
  const ttl = opts.ttlMs ?? DAY_MS;
  const notFoundTtl = opts.notFoundTtlMs ?? 10 * 60 * 1000;
  const commentsTtl = opts.commentsTtlMs ?? 10 * 60 * 1000;
  const verified = new Map<string, Promise<PullRequestInfo>>();
  const skipped = new Map<string, string[]>();

  const remember = (pr: PullRequestRef, p: Promise<PullRequestInfo>): Promise<PullRequestInfo> => {
    const k = keyOf(pr);
    verified.set(k, p);
    // A failed check is not remembered: a later call asks GitHub again.
    p.catch(() => {
      if (verified.get(k) === p) verified.delete(k);
    });
    return p;
  };
  const verify = (pr: PullRequestRef): Promise<PullRequestInfo> =>
    verified.get(keyOf(pr)) ?? remember(pr, port.getPullRequest(pr));

  async function through<T>(
    pr: PullRequestRef,
    sha: string,
    key: (info: PullRequestInfo) => string,
    schema: z.ZodType<T>,
    maxAgeMs: number | ((value: T) => number),
    load: () => Promise<T>,
  ): Promise<T> {
    // Access check first, before any cache lookup.
    const info = await verify(pr);
    const k = key(info);
    const owner = pr.owner.toLowerCase();
    const repo = pr.repo.toLowerCase();
    try {
      const hit = await store.get(owner, repo, sha, k);
      if (hit) {
        const parsed = schema.safeParse(hit.value);
        const limit = parsed.success
          ? typeof maxAgeMs === "function"
            ? maxAgeMs(parsed.data)
            : maxAgeMs
          : 0;
        if (parsed.success && now().getTime() - hit.fetchedAt.getTime() <= limit) {
          return parsed.data;
        }
      }
    } catch {
      // A broken store is a cache miss.
    }
    const value = await load();
    try {
      await store.set(owner, repo, sha, k, value);
    } catch {
      // Best effort.
    }
    return value;
  }

  return {
    getPullRequest: (pr) => remember(pr, port.getPullRequest(pr)),
    async listChangedFiles(pr, headSha) {
      const entry = await through(
        pr,
        headSha,
        (info) => `files:pr${pr.number}:base:${info.baseSha}`,
        FilesEntry,
        ttl,
        async () => {
          const files = await port.listChangedFiles(pr, headSha);
          return { files, skipped: port.skippedFiles?.(pr) ?? [] };
        },
      );
      skipped.set(keyOf(pr), entry.skipped);
      return entry.files;
    },
    skippedFiles: (pr) => [...(skipped.get(keyOf(pr)) ?? [])],
    getTree: (pr, headSha) =>
      through(
        pr,
        headSha,
        () => "tree",
        RepoTree,
        ttl,
        () => port.getTree(pr, headSha),
      ),
    // Content is addressed by commit: the `sha` plays the role of the head SHA column.
    async getFileContent(pr, path, sha) {
      const entry = await through(
        pr,
        sha,
        () => `file:${path}`,
        FileEntry,
        (v) => ("notFound" in v ? notFoundTtl : ttl),
        async () => {
          try {
            return await port.getFileContent(pr, path, sha);
          } catch (err) {
            // Only a real upstream 404 is remembered: a local refusal (unsafe path, bad SHA)
            // never reached GitHub and says nothing about the file.
            const validated = isSafeRepoPath(path) && GitSha.safeParse(sha).success;
            if (validated && err instanceof GitHubError && err.code === "not_found") {
              return { notFound: true as const };
            }
            throw err;
          }
        },
      );
      if ("notFound" in entry) throw new GitHubError("not_found");
      return entry;
    },
    listReviewComments: (pr, headSha) =>
      through(
        pr,
        headSha,
        () => `comments:pr${pr.number}`,
        ExistingReviewCommentList,
        commentsTtl,
        () => port.listReviewComments(pr, headSha),
      ),
    listCommitAuthors: (pr, headSha, path) =>
      through(
        pr,
        headSha,
        // A path history is repository-wide at that commit; the PR author list is per PR.
        () => (path === undefined ? `authors:pr${pr.number}:all` : `authors:path:${path}`),
        CommitAuthorList,
        ttl,
        () => port.listCommitAuthors(pr, headSha, path),
      ),
  };
}
