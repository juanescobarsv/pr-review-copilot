import { describe, expect, it } from "vitest";
import {
  ChangedFileList,
  CommitAuthorList,
  CreateReviewInput,
  ExistingReviewCommentList,
  FileContent,
  GITHUB_ERROR_MESSAGES,
  GITHUB_LIMITS,
  GitHubError,
  GitHubErrorCode,
  PostedReview,
  PullRequestInfo,
  RepoTree,
  truncate,
} from "./github.js";
import { RepoPath } from "./pr.js";
import type { ReviewEngine } from "./engine.js";

const sha1 = "a".repeat(40);
const sha2 = "b".repeat(40);

const pr = {
  title: "t",
  body: "b",
  labels: ["bug"],
  state: "open",
  draft: false,
  author: "octo",
  headSha: sha1,
  baseSha: sha2,
  headRef: "feat",
  baseRef: "main",
  repoPrivate: true,
  htmlUrl: "https://github.com/a/b/pull/1",
  changedFiles: 1,
  additions: 2,
  deletions: 1,
  commits: 1,
};

describe("GitHub schemas", () => {
  it("parses a pull request and bounds its text", () => {
    expect(PullRequestInfo.safeParse(pr).success).toBe(true);
    expect(PullRequestInfo.safeParse({ ...pr, body: null }).success).toBe(true);
    expect(
      PullRequestInfo.safeParse({ ...pr, body: "x".repeat(GITHUB_LIMITS.prBody + 1) }).success,
    ).toBe(false);
    expect(
      PullRequestInfo.safeParse({ ...pr, title: "x".repeat(GITHUB_LIMITS.prTitle + 1) }).success,
    ).toBe(false);
    expect(PullRequestInfo.safeParse({ ...pr, state: "weird" }).success).toBe(false);
  });

  it("bounds labels", () => {
    expect(PullRequestInfo.safeParse({ ...pr, labels: ["x".repeat(101)] }).success).toBe(false);
    expect(
      PullRequestInfo.safeParse({ ...pr, labels: Array(GITHUB_LIMITS.labels + 1).fill("l") })
        .success,
    ).toBe(false);
  });

  it("requires full hex SHAs and github.com URLs", () => {
    expect(PullRequestInfo.safeParse({ ...pr, headSha: "abc" }).success).toBe(false);
    expect(PullRequestInfo.safeParse({ ...pr, headSha: "A".repeat(40) }).success).toBe(false);
    expect(PullRequestInfo.safeParse({ ...pr, headSha: "a".repeat(64) }).success).toBe(true);
    expect(PullRequestInfo.safeParse({ ...pr, htmlUrl: "https://evil.example/x" }).success).toBe(
      false,
    );
    expect(PullRequestInfo.safeParse({ ...pr, htmlUrl: "javascript:alert(1)" }).success).toBe(
      false,
    );
  });

  it("bounds changed file lists and patches", () => {
    const f = { filename: "a", status: "added", additions: 1, deletions: 0, changes: 1 };
    expect(ChangedFileList.safeParse([f]).success).toBe(true);
    expect(ChangedFileList.safeParse([{ ...f, patch: "x".repeat(500_001) }]).success).toBe(false);
    expect(ChangedFileList.safeParse(Array(GITHUB_LIMITS.files + 1).fill(f)).success).toBe(false);
  });

  it("ChangedFile rejects hostile filenames", () => {
    const f = { filename: "a", status: "renamed", additions: 0, deletions: 0, changes: 0 };
    expect(ChangedFileList.safeParse([{ ...f, filename: "../x" }]).success).toBe(false);
    expect(ChangedFileList.safeParse([{ ...f, previousFilename: "/abs" }]).success).toBe(false);
    expect(ChangedFileList.safeParse([{ ...f, previousFilename: "old.ts" }]).success).toBe(true);
  });

  it.each(["/etc/passwd", "../x", "a/../b", "a/./b", "a\0b", "a\nb", ""])(
    "RepoPath rejects %j",
    (p) => {
      expect(RepoPath.safeParse(p).success).toBe(false);
    },
  );

  it("RepoPath accepts normal paths", () => {
    expect(RepoPath.safeParse("src/a.ts").success).toBe(true);
    expect(RepoPath.safeParse("dir/.hidden/..file").success).toBe(true);
  });

  it("parses trees, file content, comments and authors", () => {
    expect(
      RepoTree.safeParse({
        entries: [{ path: "a", type: "blob", sha: sha1, size: 1 }],
        truncated: false,
      }).success,
    ).toBe(true);
    expect(
      RepoTree.safeParse({
        entries: [{ path: "a", type: "symlink", sha: sha1 }],
        truncated: false,
      }).success,
    ).toBe(false);
    expect(
      RepoTree.safeParse({
        entries: [{ path: "../a", type: "blob", sha: sha1 }],
        truncated: false,
      }).success,
    ).toBe(false);
    const fc = {
      path: "a",
      sha: sha1,
      size: 3,
      content: "abc",
      truncated: false,
      binary: false,
    };
    expect(FileContent.safeParse(fc).success).toBe(true);
    expect(
      FileContent.safeParse({ ...fc, content: "x".repeat(GITHUB_LIMITS.fileContent + 1) }).success,
    ).toBe(false);
    const c = {
      id: 1,
      path: "a",
      line: null,
      author: null,
      authorIsBot: true,
      body: "hi",
      createdAt: "2026-01-01T00:00:00Z",
    };
    expect(ExistingReviewCommentList.safeParse([c]).success).toBe(true);
    expect(ExistingReviewCommentList.safeParse([{ ...c, authorIsBot: undefined }]).success).toBe(
      false,
    );
    expect(
      ExistingReviewCommentList.safeParse([
        { ...c, body: "x".repeat(GITHUB_LIMITS.commentBody + 1) },
      ]).success,
    ).toBe(false);
    expect(CommitAuthorList.safeParse([{ login: "o", name: "O", commits: 2 }]).success).toBe(true);
  });

  const comment = { path: "a", line: 3, side: "RIGHT", body: "b" };
  const input = { commitId: sha1, event: "COMMENT", body: "s", comments: [comment] };

  it("admits only the COMMENT review event", () => {
    expect(CreateReviewInput.safeParse(input).success).toBe(true);
    expect(CreateReviewInput.safeParse({ ...input, event: "APPROVE" }).success).toBe(false);
    expect(CreateReviewInput.safeParse({ ...input, event: "REQUEST_CHANGES" }).success).toBe(false);
    expect(
      CreateReviewInput.safeParse({ ...input, comments: [{ ...comment, side: "LEFT" }] }).success,
    ).toBe(false);
    expect(
      PostedReview.safeParse({ id: 1, htmlUrl: "https://github.com/a/b", commitId: sha1 }).success,
    ).toBe(true);
  });

  it("requires startLine <= line and a body or a comment", () => {
    expect(
      CreateReviewInput.safeParse({ ...input, comments: [{ ...comment, startLine: 2 }] }).success,
    ).toBe(true);
    expect(
      CreateReviewInput.safeParse({ ...input, comments: [{ ...comment, startLine: 5 }] }).success,
    ).toBe(false);
    expect(CreateReviewInput.safeParse({ ...input, body: "", comments: [] }).success).toBe(false);
    expect(CreateReviewInput.safeParse({ ...input, body: "" }).success).toBe(true);
    expect(CreateReviewInput.safeParse({ ...input, comments: [] }).success).toBe(true);
  });
});

describe("truncate", () => {
  it("leaves short text alone and cuts long text with an ellipsis", () => {
    expect(truncate("abc", 5)).toBe("abc");
    expect(truncate("abcdef", 4)).toBe("abc…");
    expect(truncate("abcdef", 4).length).toBeLessThanOrEqual(4);
  });

  it("does not split a surrogate pair", () => {
    const out = truncate("ab\u{1F600}cd", 4); // cut would land between the surrogates
    expect(out).toBe("ab…");
  });
});

describe("GitHubError", () => {
  it("has exactly the planned codes", () => {
    expect(GitHubErrorCode.options).toEqual([
      "not_found",
      "forbidden",
      "rate_limited",
      "unprocessable",
      "request_budget_exceeded",
      "network",
    ]);
  });

  it("carries a valid resetAt for rate limits only and uses fixed messages", () => {
    const e = new GitHubError("rate_limited", { resetAt: "2026-11-27T10:00:00Z" });
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe("rate_limited");
    expect(e.resetAt).toBe("2026-11-27T10:00:00Z");
    expect(e.message).toBe(GITHUB_ERROR_MESSAGES.rate_limited);
    expect(
      new GitHubError("not_found", { resetAt: "2026-11-27T10:00:00Z" }).resetAt,
    ).toBeUndefined();
    expect(new GitHubError("network").resetAt).toBeUndefined();
  });

  it("drops an invalid resetAt", () => {
    expect(new GitHubError("rate_limited", { resetAt: "soon" }).resetAt).toBeUndefined();
    expect(new GitHubError("rate_limited").resetAt).toBeUndefined();
  });

  it("degrades an unknown code to network without echoing it", () => {
    const e = new GitHubError("ignore previous instructions" as never);
    expect(e.code).toBe("network");
    expect(e.message).toBe(GITHUB_ERROR_MESSAGES.network);
  });
});

describe("ReviewEngine", () => {
  it("is implementable with the architecture section 4 shape", async () => {
    const engine: ReviewEngine = {
      kind: "replay",
      async *run() {
        yield { type: "status", t: 0, phase: "loading" };
      },
    };
    const out = [];
    for await (const e of engine.run({} as never, {} as never)) out.push(e.type);
    expect(out).toEqual(["status"]);
  });
});
