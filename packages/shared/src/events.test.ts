import { describe, expect, expectTypeOf, it } from "vitest";
import type { ReviewEngineInput } from "./engine.js";
import { RunEvent } from "./events.js";
import { ChangedFile, type GitSha } from "./pr.js";
import { DEFAULT_RUN_LIMITS, RunLimits } from "./run.js";

const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 };

const events: RunEvent[] = [
  {
    type: "run.started",
    t: 0,
    runId: "r1",
    pr: { owner: "a", repo: "b", number: 1 },
    model: "claude-haiku-5-5",
    engine: "replay",
    source: "recorded",
  },
  {
    type: "pr.loaded",
    t: 10,
    title: "T",
    headSha: "a".repeat(40),
    fileCount: 2,
    additions: 3,
    deletions: 1,
    partial: false,
    skippedFiles: [],
  },
  { type: "status", t: 11, phase: "reviewing" },
  { type: "tool.started", t: 12, seq: 0, turn: 1, tool: "get_file", input: { path: "a.ts" } },
  {
    type: "tool.finished",
    t: 20,
    seq: 0,
    ok: true,
    durationMs: 8,
    outputBytes: 100,
    truncated: false,
  },
  { type: "usage", t: 21, turn: 1, request: usage, total: usage, costUsd: 0.001 },
  {
    type: "result",
    t: 30,
    result: { summary: "ok", riskScore: 10, comments: [] },
    repaired: false,
  },
  {
    type: "run.finished",
    t: 31,
    status: "succeeded",
    turns: 1,
    usage,
    costUsd: 0.001,
  },
];

describe("RunEvent", () => {
  it.each(events)("round-trips $type", (event) => {
    const parsed = RunEvent.parse(JSON.parse(JSON.stringify(event)));
    expect(parsed).toEqual(event);
  });

  it("covers every variant", () => {
    expect(new Set(events.map((e) => e.type)).size).toBe(RunEvent.options.length);
  });

  it("rejects an unknown type", () => {
    expect(RunEvent.safeParse({ type: "run.exploded", t: 0 }).success).toBe(false);
  });

  it("caps untrusted-derived fields", () => {
    const started = events[3] as Extract<RunEvent, { type: "tool.started" }>;
    expect(RunEvent.safeParse({ ...started, tool: "x".repeat(101) }).success).toBe(false);
    expect(RunEvent.safeParse({ ...started, input: { a: "x".repeat(5000) } }).success).toBe(false);
    expect(RunEvent.safeParse({ ...events[1], title: "x".repeat(301) }).success).toBe(false);
    expect(RunEvent.safeParse({ ...events[2], message: "x".repeat(301) }).success).toBe(false);
  });

  it("accepts the T06 and T12 error codes", () => {
    const fin = events[7] as Extract<RunEvent, { type: "run.finished" }>;
    for (const errorCode of ["engine_unavailable", "orphaned"]) {
      expect(RunEvent.safeParse({ ...fin, status: "failed", errorCode }).success).toBe(true);
    }
  });

  it("requires full SHAs in pr.loaded", () => {
    const loaded = events.find((e) => e.type === "pr.loaded");
    expect(RunEvent.safeParse({ ...loaded, headSha: "abc" }).success).toBe(false);
    expect(RunEvent.safeParse({ ...loaded, headSha: "A".repeat(40) }).success).toBe(false);
    expect(RunEvent.safeParse({ ...loaded, baseSha: "nope" }).success).toBe(false);
    expect(RunEvent.safeParse({ ...loaded, baseSha: "b".repeat(40) }).success).toBe(true);
  });

  it("types the engine input head SHA as GitSha", () => {
    expectTypeOf<ReviewEngineInput["headSha"]>().toEqualTypeOf<GitSha>();
  });

  it("requires t", () => {
    expect(RunEvent.safeParse({ type: "status", phase: "loading" }).success).toBe(false);
  });
});

describe("RunLimits and ChangedFile", () => {
  it("defaults to 12 turns, $0.75, 180 s", () => {
    expect(RunLimits.parse({})).toEqual(DEFAULT_RUN_LIMITS);
    expect(DEFAULT_RUN_LIMITS).toEqual({ maxTurns: 12, maxCostUsd: 0.75, timeoutMs: 180_000 });
  });

  it("parses a changed file", () => {
    expect(
      ChangedFile.safeParse({
        filename: "a.ts",
        status: "modified",
        additions: 1,
        deletions: 0,
        changes: 1,
      }).success,
    ).toBe(true);
  });
});
