import { describe, expect, it } from "vitest";
import { inspect } from "node:util";
import { ApiError, BudgetStatus, PostReviewRequest, ReviewRunRequest, RunDetail } from "./api.js";
import { Secret } from "./secret.js";

const url = "https://github.com/a/b/pull/1";

describe("ReviewRunRequest", () => {
  it("accepts a prUrl and applies defaults", () => {
    expect(ReviewRunRequest.parse({ prUrl: url })).toEqual({
      prUrl: url,
      model: "claude-haiku-5-5",
      keySource: "server",
      mode: "live",
    });
  });

  it("stores the PR URL canonical and trimmed", () => {
    const r = ReviewRunRequest.parse({ prUrl: `  ${url}/files?x=1  ` });
    expect(r.prUrl).toBe(url);
  });

  it("rejects an oversized URL", () => {
    expect(ReviewRunRequest.safeParse({ prUrl: `${url}/${"a".repeat(2100)}` }).success).toBe(false);
  });

  it("wraps byoKey in a Secret that does not leak", () => {
    const r = ReviewRunRequest.parse({ prUrl: url, keySource: "byo", byoKey: "sk-ant-abc123" });
    expect(r.byoKey).toBeInstanceOf(Secret);
    expect(r.byoKey?.reveal()).toBe("sk-ant-abc123");
    expect(JSON.stringify(r)).not.toContain("sk-ant-abc123");
    expect(inspect(r)).not.toContain("sk-ant-abc123");
  });

  it.each(["has space", "tab\tkey", "ключ", "a".repeat(257)])("rejects byoKey %j", (byoKey) => {
    expect(ReviewRunRequest.safeParse({ prUrl: url, keySource: "byo", byoKey }).success).toBe(
      false,
    );
  });

  it.each(["Bad", "-x", "a/b", "../x", "a".repeat(65)])("rejects sampleId %j", (sampleId) => {
    expect(ReviewRunRequest.safeParse({ sampleId }).success).toBe(false);
  });

  it("recorded mode requires a sampleId and the server key", () => {
    expect(ReviewRunRequest.safeParse({ prUrl: url, mode: "recorded" }).success).toBe(false);
    expect(
      ReviewRunRequest.safeParse({
        sampleId: "s1",
        mode: "recorded",
        keySource: "byo",
        byoKey: "k",
      }).success,
    ).toBe(false);
  });

  it("accepts a sampleId in recorded mode", () => {
    expect(ReviewRunRequest.safeParse({ sampleId: "s1", mode: "recorded" }).success).toBe(true);
  });

  it("requires exactly one of prUrl or sampleId", () => {
    expect(ReviewRunRequest.safeParse({}).success).toBe(false);
    expect(ReviewRunRequest.safeParse({ prUrl: url, sampleId: "s1" }).success).toBe(false);
  });

  it("rejects a non-GitHub PR URL", () => {
    expect(ReviewRunRequest.safeParse({ prUrl: "https://example.com/a/b/pull/1" }).success).toBe(
      false,
    );
  });

  it("requires byoKey if and only if keySource is byo", () => {
    expect(ReviewRunRequest.safeParse({ prUrl: url, keySource: "byo" }).success).toBe(false);
    expect(ReviewRunRequest.safeParse({ prUrl: url, keySource: "byo", byoKey: "k" }).success).toBe(
      true,
    );
    expect(
      ReviewRunRequest.safeParse({ prUrl: url, keySource: "server", byoKey: "k" }).success,
    ).toBe(false);
  });

  it("rejects an unknown mode or model", () => {
    expect(ReviewRunRequest.safeParse({ prUrl: url, mode: "seed" }).success).toBe(false);
    expect(ReviewRunRequest.safeParse({ prUrl: url, model: "x" }).success).toBe(false);
  });
});

describe("other API contracts", () => {
  it("parses BudgetStatus", () => {
    expect(
      BudgetStatus.safeParse({
        dailyBudgetUsd: 5,
        spentUsd: 1,
        reservedUsd: 0.75,
        remainingUsd: 3.25,
        runs: 2,
        runLimit: 40,
        resetAt: "2026-11-28T00:00:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("accepts a clamped or negative remainingUsd", () => {
    const base = {
      dailyBudgetUsd: 5,
      spentUsd: 5.2,
      reservedUsd: 0,
      runs: 9,
      runLimit: 40,
      resetAt: "x",
    };
    expect(BudgetStatus.safeParse({ ...base, remainingUsd: 0 }).success).toBe(true);
  });

  it("rejects duplicate or out-of-range comment indexes", () => {
    expect(PostReviewRequest.safeParse({ commentIdxs: [1, 1] }).success).toBe(false);
    expect(PostReviewRequest.safeParse({ commentIdxs: [50] }).success).toBe(false);
  });

  it("parses RunDetail with tool calls and post state", () => {
    const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const detail = {
      id: "r1",
      prUrl: url,
      owner: "a",
      repo: "b",
      prNumber: 1,
      headSha: "a".repeat(40),
      source: "live",
      engine: "messages",
      model: "claude-haiku-5-5",
      keySource: "server",
      status: "failed",
      usage,
      riskScore: null,
      commentCount: 0,
      costUsd: 0,
      latencyMs: null,
      createdAt: "x",
      summary: null,
      result: null,
      partial: false,
      skippedFiles: [],
      repaired: false,
      turns: 0,
      sdkCostUsd: null,
      errorCode: "orphaned",
      errorMessage: null,
      finishedAt: null,
      toolCalls: [
        {
          seq: 0,
          turn: 1,
          tool: "get_file",
          input: {},
          ok: false,
          errorCode: "not_found",
          durationMs: 3,
          outputBytes: 0,
          truncated: false,
          startedAt: "x",
        },
      ],
      post: {
        status: "posted",
        headSha: "a".repeat(40),
        commentIdxs: [0],
        githubReviewId: 7,
        htmlUrl: "https://github.com/a/b/pull/1#r",
        error: null,
      },
    };
    expect(RunDetail.safeParse(detail).success).toBe(true);
    expect(RunDetail.safeParse({ ...detail, post: null }).success).toBe(true);
    // A run that failed before pr.loaded has no head SHA.
    expect(RunDetail.safeParse({ ...detail, headSha: null }).success).toBe(true);
    expect(RunDetail.safeParse({ ...detail, headSha: "abc" }).success).toBe(false);
  });

  it("requires at least one comment index to post", () => {
    expect(PostReviewRequest.safeParse({ commentIdxs: [] }).success).toBe(false);
    expect(PostReviewRequest.safeParse({ commentIdxs: [0, 2] }).success).toBe(true);
  });

  it("parses ApiError with trimmed issues only", () => {
    expect(
      ApiError.safeParse({
        code: "invalid_request",
        message: "bad",
        issues: [{ code: "custom", path: ["byoKey"], message: "x" }],
      }).success,
    ).toBe(true);
    expect(
      ApiError.safeParse({ code: "invalid_request", message: "bad", issues: [{ input: "k" }] })
        .success,
    ).toBe(false);
  });

  it("parses ApiError with resetAt", () => {
    expect(
      ApiError.safeParse({
        code: "budget_exceeded",
        message: "no budget",
        resetAt: "2026-11-28T00:00:00Z",
      }).success,
    ).toBe(true);
  });
});
