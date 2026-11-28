import { z } from "zod";
import { ChangedFile, GitSha, RepoPath } from "./pr.js";
import type { PullRequestRef } from "./review.js";

const count = z.number().int().nonnegative();
const sha = GitSha;
const path = RepoPath;
const login = z.string().min(1).max(100);
const url = z
  .string()
  .max(2048)
  .startsWith("https://github.com/", { message: "Must be a github.com URL" });
const isoTime = z.iso.datetime({ offset: true });

/** Bounds applied to GitHub-derived text; adapters truncate to these before parsing. */
export const GITHUB_LIMITS = {
  prTitle: 300,
  prBody: 20_000,
  labels: 50,
  fileContent: 200_000,
  commentBody: 10_000,
  reviewBody: 65_536,
  files: 3000,
  /** Sum of all patch characters per run; adapters drop patches beyond this budget. */
  totalPatchChars: 2_000_000,
  treeEntries: 20_000,
  comments: 500,
  authors: 250,
} as const;

/**
 * Cuts text to at most `max` UTF-16 units (ending in an ellipsis when cut) without splitting a
 * surrogate pair. Adapters use it to fit GitHub-derived text into `GITHUB_LIMITS`.
 */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, Math.max(0, max - 1));
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

export const PullRequestInfo = z.object({
  /** Adapters `truncate` to GITHUB_LIMITS.prTitle, matching `pr.loaded.title`. */
  title: z.string().max(GITHUB_LIMITS.prTitle),
  /** GitHub returns null for an empty description. */
  body: z.string().max(GITHUB_LIMITS.prBody).nullable(),
  labels: z.array(z.string().max(100)).max(GITHUB_LIMITS.labels),
  state: z.enum(["open", "closed", "merged"]),
  draft: z.boolean(),
  author: login.nullable(),
  headSha: sha,
  baseSha: sha,
  headRef: z.string().max(255),
  baseRef: z.string().max(255),
  repoPrivate: z.boolean(),
  htmlUrl: url,
  changedFiles: count,
  additions: count,
  deletions: count,
  commits: count,
});
export type PullRequestInfo = z.infer<typeof PullRequestInfo>;

export const ChangedFileList = z.array(ChangedFile).max(GITHUB_LIMITS.files);

export const TreeEntry = z.object({
  path,
  type: z.enum(["blob", "tree", "commit"]),
  sha,
  size: count.optional(),
});
export type TreeEntry = z.infer<typeof TreeEntry>;

export const RepoTree = z.object({
  entries: z.array(TreeEntry).max(GITHUB_LIMITS.treeEntries),
  /** True when GitHub or the adapter cut the listing. */
  truncated: z.boolean(),
});
export type RepoTree = z.infer<typeof RepoTree>;

export const FileContent = z.object({
  path,
  sha,
  size: count,
  /** Text content, cut to GITHUB_LIMITS.fileContent; empty for binary files. */
  content: z.string().max(GITHUB_LIMITS.fileContent),
  truncated: z.boolean(),
  binary: z.boolean(),
});
export type FileContent = z.infer<typeof FileContent>;

export const ExistingReviewComment = z.object({
  id: z.number().int(),
  path,
  line: z.number().int().positive().nullable(),
  author: login.nullable(),
  authorIsBot: z.boolean(),
  body: z.string().max(GITHUB_LIMITS.commentBody),
  createdAt: z.string().max(64),
});
export type ExistingReviewComment = z.infer<typeof ExistingReviewComment>;
export const ExistingReviewCommentList = z.array(ExistingReviewComment).max(GITHUB_LIMITS.comments);

export const CommitAuthor = z.object({
  login: login.nullable(),
  name: z.string().max(200),
  commits: count,
});
export type CommitAuthor = z.infer<typeof CommitAuthor>;
export const CommitAuthorList = z.array(CommitAuthor).max(GITHUB_LIMITS.authors);

export const ReviewLineComment = z
  .object({
    path,
    line: z.number().int().positive(),
    side: z.literal("RIGHT"),
    startLine: z.number().int().positive().optional(),
    startSide: z.literal("RIGHT").optional(),
    body: z.string().min(1).max(GITHUB_LIMITS.commentBody),
  })
  .refine((c) => c.startLine === undefined || c.startLine <= c.line, {
    message: "startLine must be <= line",
    path: ["startLine"],
  });
export type ReviewLineComment = z.infer<typeof ReviewLineComment>;

/** `event` admits only COMMENT: the app never approves or requests changes. */
export const CreateReviewInput = z
  .object({
    commitId: sha,
    event: z.literal("COMMENT"),
    body: z.string().max(GITHUB_LIMITS.reviewBody),
    comments: z.array(ReviewLineComment).max(50),
  })
  .refine((r) => r.body.length > 0 || r.comments.length > 0, {
    message: "A review needs a body or at least one comment",
    path: ["body"],
  });
export type CreateReviewInput = z.infer<typeof CreateReviewInput>;

export const PostedReview = z.object({
  id: z.number().int(),
  htmlUrl: url,
  commitId: sha,
});
export type PostedReview = z.infer<typeof PostedReview>;

export const GitHubErrorCode = z.enum([
  "not_found",
  "forbidden",
  "rate_limited",
  "unprocessable",
  "request_budget_exceeded",
  "network",
]);
export type GitHubErrorCode = z.infer<typeof GitHubErrorCode>;

/** Fixed messages: upstream text is untrusted and never copied into errors. */
export const GITHUB_ERROR_MESSAGES: Record<GitHubErrorCode, string> = {
  not_found: "GitHub resource not found or not accessible",
  forbidden: "GitHub denied access to the resource",
  rate_limited: "GitHub rate limit reached",
  unprocessable: "GitHub rejected the request",
  request_budget_exceeded: "Per-run GitHub request budget exceeded",
  network: "Could not reach GitHub",
};

export class GitHubError extends Error {
  readonly code: GitHubErrorCode;
  /** ISO time when the rate limit resets; only for `rate_limited`, dropped if not valid ISO. */
  readonly resetAt?: string;

  constructor(code: GitHubErrorCode, opts: { resetAt?: string } = {}) {
    // Unknown codes from untyped callers degrade to "network" instead of leaking text.
    const safe = GitHubErrorCode.safeParse(code).success ? code : "network";
    super(GITHUB_ERROR_MESSAGES[safe]);
    this.name = "GitHubError";
    this.code = safe;
    if (
      safe === "rate_limited" &&
      opts.resetAt !== undefined &&
      isoTime.safeParse(opts.resetAt).success
    ) {
      this.resetAt = opts.resetAt;
    }
  }
}

/**
 * Note for find_related_files: `coChanged` derives from the PR's own changed files only
 * (`listChangedFiles`), so there is no port method for repository commit history.
 */
export interface GitHubReadPort {
  getPullRequest(pr: PullRequestRef): Promise<PullRequestInfo>;
  listChangedFiles(pr: PullRequestRef, headSha: string): Promise<ChangedFile[]>;
  getTree(pr: PullRequestRef, headSha: string): Promise<RepoTree>;
  /** `sha` is the head or base commit to read the file at. */
  getFileContent(pr: PullRequestRef, path: string, sha: string): Promise<FileContent>;
  listReviewComments(pr: PullRequestRef, headSha: string): Promise<ExistingReviewComment[]>;
  /** Committers of the PR, or of one `path` (ownership); `headSha` is the cache key. */
  listCommitAuthors(pr: PullRequestRef, headSha: string, path?: string): Promise<CommitAuthor[]>;
}

export interface GitHubWritePort {
  /** Finds a review whose body contains the hidden run marker. */
  findReviewByMarker(pr: PullRequestRef, marker: string): Promise<PostedReview | null>;
  createReview(pr: PullRequestRef, input: CreateReviewInput): Promise<PostedReview>;
}
