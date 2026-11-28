import { describe, expect, it } from "vitest";
import { parsePullRequestUrl, ReviewComment, ReviewResult } from "./review.js";

describe("parsePullRequestUrl", () => {
  it("parses a canonical PR URL", () => {
    expect(parsePullRequestUrl("https://github.com/vercel/next.js/pull/123")).toEqual({
      owner: "vercel",
      repo: "next.js",
      number: 123,
    });
  });

  it("accepts trailing paths and query strings", () => {
    expect(parsePullRequestUrl("https://github.com/a/b/pull/7/files?diff=split")?.number).toBe(7);
  });

  it.each([
    "https://gitlab.com/a/b/pull/1",
    "https://github.com/a/b/issues/1",
    "https://github.com/a/b/pull/0",
    "not a url",
    "https://github.com/../b/pull/1",
    "https://github.com/a/../pull/1",
    "https://github.com/a/b/pull/2147483648",
    `https://github.com/${"a".repeat(40)}/b/pull/1`,
  ])("rejects %s", (url) => {
    expect(parsePullRequestUrl(url)).toBeNull();
  });
});

describe("ReviewComment", () => {
  const base = {
    path: "src/a.ts",
    line: 10,
    severity: "major",
    category: "bug",
    title: "Off-by-one",
    body: "Loop skips the last element.",
  } as const;

  it("accepts a valid comment", () => {
    expect(ReviewComment.safeParse(base).success).toBe(true);
  });

  it("rejects endLine before line", () => {
    expect(ReviewComment.safeParse({ ...base, endLine: 5 }).success).toBe(false);
  });
});

describe("ReviewResult", () => {
  it("bounds riskScore to 0..100", () => {
    expect(ReviewResult.safeParse({ summary: "ok", riskScore: 101, comments: [] }).success).toBe(
      false,
    );
  });
});
