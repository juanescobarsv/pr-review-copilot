import { createHash } from "node:crypto";
import { structuredPatch } from "diff";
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
  MAX_PATCH_CHARS,
  PullRequestInfo,
  PullRequestRef,
  RepoPath,
  RepoTree,
  truncate,
  type GitHubReadPort,
} from "@prc/shared";

/**
 * Accepts a `Map` or a plain object (own enumerable keys) and normalises to a `Map`. Maps are used
 * throughout so names such as `constructor`, `toString` or `__proto__` are ordinary entries.
 */
function mapOf<V extends z.ZodType>(value: V) {
  return z
    .custom<Map<string, unknown> | Record<string, unknown>>(
      (v) => v instanceof Map || (typeof v === "object" && v !== null && !Array.isArray(v)),
      { message: "Expected a Map or an object" },
    )
    .transform((v, ctx) => {
      const out = new Map<string, z.output<V>>();
      const entries = v instanceof Map ? [...v.entries()] : Object.entries(v);
      if (entries.length > GITHUB_LIMITS.treeEntries) {
        ctx.addIssue({ code: "custom", message: "Too many entries" });
        return z.NEVER;
      }
      for (const [k, raw] of entries) {
        const r = value.safeParse(raw);
        if (typeof k !== "string" || !r.success) {
          ctx.addIssue({ code: "custom", message: "Invalid entry" });
          return z.NEVER;
        }
        out.set(k, r.data);
      }
      return out;
    });
}

/**
 * An in-memory pull request: the base and head trees as `path -> text` maps. Names are plain
 * strings on purpose so a fixture can carry hostile file names; the adapter skips those that fail
 * `RepoPath` instead of failing the PR.
 */
export const PrFixture = z.object({
  ref: PullRequestRef,
  title: z.string(),
  body: z.string().nullable(),
  labels: z.array(z.string()).default([]),
  state: z.enum(["open", "closed", "merged"]).default("open"),
  draft: z.boolean().default(false),
  author: z.string().nullable().default("fixture-alice"),
  headRef: z.string().default("feature"),
  baseRef: z.string().default("main"),
  repoPrivate: z.boolean().default(true),
  commits: z.number().int().positive().default(1),
  base: mapOf(z.string()),
  head: mapOf(z.string()),
  comments: z.array(ExistingReviewComment).default([]),
  commitAuthors: z.array(CommitAuthor).default([]),
  /** Authors per path for `listCommitAuthors(pr, sha, path)`. */
  pathAuthors: mapOf(z.array(CommitAuthor)).default(() => new Map()),
});
export type PrFixture = z.output<typeof PrFixture>;
export type PrFixtureInput = z.input<typeof PrFixture>;

type Tree = ReadonlyMap<string, string>;

const sha1 = (data: string): string => createHash("sha1").update(data).digest("hex");

/** Deterministic commit id: a content hash of the whole tree, salted by role. */
export function treeSha(role: "base" | "head", tree: Tree): string {
  const h = createHash("sha1").update(`${role}\0`);
  for (const path of [...tree.keys()].sort()) {
    h.update(`${path}\0${sha1(tree.get(path) ?? "")}\0`);
  }
  return h.digest("hex");
}

/** Git blob id of a text file (what `git hash-object` prints). */
export function blobSha(content: string): string {
  const bytes = Buffer.from(content, "utf8");
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

function toGithubPatch(
  oldText: string,
  newText: string,
): { patch: string; add: number; del: number } {
  const sp = structuredPatch("a", "b", oldText, newText, "", "", { context: 3 });
  const out: string[] = [];
  let add = 0;
  let del = 0;
  for (const h of sp.hunks) {
    // Git writes start 0 for an empty side (new or deleted file); jsdiff says 1.
    const oldStart = h.oldLines === 0 ? 0 : h.oldStart;
    const newStart = h.newLines === 0 ? 0 : h.newStart;
    out.push(`@@ -${oldStart},${h.oldLines} +${newStart},${h.newLines} @@`);
    for (const line of h.lines) {
      if (line.startsWith("+")) add++;
      else if (line.startsWith("-")) del++;
      out.push(line);
    }
  }
  return { patch: out.join("\n"), add, del };
}

function countLines(text: string | undefined): number {
  if (!text) return 0;
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

export interface ComputedChanges {
  files: ChangedFile[];
  /** File names that failed `RepoPath` and were left out of the PR. */
  skipped: string[];
}

/** Diffs the base and head trees into GitHub-shaped changed files, respecting the patch budget. */
export function computeChangedFiles(fixture: { base: Tree; head: Tree }): ComputedChanges {
  const { base, head } = fixture;
  const names = [...new Set([...base.keys(), ...head.keys()])].sort();
  const files: ChangedFile[] = [];
  const skipped: string[] = [];
  let patchChars = 0;
  for (const name of names) {
    const before = base.get(name);
    const after = head.get(name);
    if (before === after) continue;
    if (!RepoPath.safeParse(name).success) {
      skipped.push(name);
      continue;
    }
    if (files.length >= GITHUB_LIMITS.files) {
      skipped.push(name);
      continue;
    }
    // A side beyond the file limit is not diffed (quadratic cost): file listed, patch dropped.
    const oversized =
      (before?.length ?? 0) > GITHUB_LIMITS.fileContent ||
      (after?.length ?? 0) > GITHUB_LIMITS.fileContent;
    const { patch, add, del } = oversized
      ? { patch: "", add: countLines(after), del: countLines(before) }
      : toGithubPatch(before ?? "", after ?? "");
    const fits =
      !oversized &&
      patch.length <= MAX_PATCH_CHARS &&
      patchChars + patch.length <= GITHUB_LIMITS.totalPatchChars;
    if (fits) patchChars += patch.length;
    files.push(
      ChangedFile.parse({
        filename: name,
        status: before === undefined ? "added" : after === undefined ? "removed" : "modified",
        additions: add,
        deletions: del,
        changes: add + del,
        ...(fits && patch.length > 0 ? { patch } : {}),
      }),
    );
  }
  return { files, skipped };
}

const keyOf = (pr: PullRequestRef): string => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();

interface Entry {
  fixture: PrFixture;
  headSha: string;
  baseSha: string;
  changes: ComputedChanges;
}

/** `GitHubReadPort` over in-memory fixtures; never touches the network or the file system. */
export class FixtureGitHubAdapter implements GitHubReadPort {
  private readonly entries = new Map<string, Entry>();

  constructor(fixtures: readonly PrFixtureInput[]) {
    for (const input of fixtures) {
      const fixture = PrFixture.parse(input);
      this.entries.set(keyOf(fixture.ref), {
        fixture,
        headSha: treeSha("head", fixture.head),
        baseSha: treeSha("base", fixture.base),
        changes: computeChangedFiles(fixture),
      });
    }
  }

  /** Names left out of the PR because they are not valid repository paths. */
  skippedFiles(pr: PullRequestRef): string[] {
    return [...this.entry(pr).changes.skipped];
  }

  async getPullRequest(pr: PullRequestRef): Promise<PullRequestInfo> {
    const { fixture, headSha, baseSha, changes } = this.entry(pr);
    const additions = changes.files.reduce((n, f) => n + f.additions, 0);
    const deletions = changes.files.reduce((n, f) => n + f.deletions, 0);
    return PullRequestInfo.parse({
      title: truncate(fixture.title, GITHUB_LIMITS.prTitle),
      body: fixture.body === null ? null : truncate(fixture.body, GITHUB_LIMITS.prBody),
      labels: fixture.labels.slice(0, GITHUB_LIMITS.labels),
      state: fixture.state,
      draft: fixture.draft,
      author: fixture.author,
      headSha,
      baseSha,
      headRef: fixture.headRef,
      baseRef: fixture.baseRef,
      repoPrivate: fixture.repoPrivate,
      htmlUrl: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
      changedFiles: changes.files.length + changes.skipped.length,
      additions,
      deletions,
      commits: fixture.commits,
    });
  }

  async listChangedFiles(pr: PullRequestRef, headSha: string): Promise<ChangedFile[]> {
    const e = this.entry(pr);
    this.requireHead(e, headSha);
    return ChangedFileList.parse(e.changes.files);
  }

  async getTree(pr: PullRequestRef, headSha: string): Promise<RepoTree> {
    const e = this.entry(pr);
    this.requireHead(e, headSha);
    const entries = [...e.fixture.head.keys()]
      .filter((p) => RepoPath.safeParse(p).success)
      .sort()
      .map((path) => {
        const content = e.fixture.head.get(path) ?? "";
        return {
          path,
          type: "blob" as const,
          sha: blobSha(content),
          size: Buffer.byteLength(content),
        };
      });
    const truncated = entries.length > GITHUB_LIMITS.treeEntries;
    return RepoTree.parse({ entries: entries.slice(0, GITHUB_LIMITS.treeEntries), truncated });
  }

  async getFileContent(pr: PullRequestRef, path: string, sha: string): Promise<FileContent> {
    const e = this.entry(pr);
    const tree = sha === e.headSha ? e.fixture.head : sha === e.baseSha ? e.fixture.base : null;
    const content = tree?.get(path);
    if (content === undefined || !RepoPath.safeParse(path).success)
      throw new GitHubError("not_found");
    const cut = truncate(content, GITHUB_LIMITS.fileContent);
    return FileContent.parse({
      path,
      sha: blobSha(content),
      size: Buffer.byteLength(content),
      content: cut,
      truncated: cut !== content,
      binary: false,
    });
  }

  async listReviewComments(pr: PullRequestRef, headSha: string): Promise<ExistingReviewComment[]> {
    const e = this.entry(pr);
    this.requireHead(e, headSha);
    return ExistingReviewCommentList.parse(
      e.fixture.comments
        .slice(0, GITHUB_LIMITS.comments)
        .map((c) => ({ ...c, body: truncate(c.body, GITHUB_LIMITS.commentBody) })),
    );
  }

  async listCommitAuthors(
    pr: PullRequestRef,
    headSha: string,
    path?: string,
  ): Promise<CommitAuthor[]> {
    const e = this.entry(pr);
    this.requireHead(e, headSha);
    const list =
      path === undefined ? e.fixture.commitAuthors : (e.fixture.pathAuthors.get(path) ?? []);
    return CommitAuthorList.parse(list.slice(0, GITHUB_LIMITS.authors));
  }

  private entry(pr: PullRequestRef): Entry {
    const e = this.entries.get(keyOf(pr));
    if (!e) throw new GitHubError("not_found");
    return e;
  }

  private requireHead(e: Entry, headSha: string): void {
    if (headSha !== e.headSha) throw new GitHubError("not_found");
  }
}
