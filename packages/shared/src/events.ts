import { z } from "zod";
import { ModelId, TokenUsage } from "./models.js";
import { EngineKind, RunErrorCode, RunSource, RunStatus } from "./run.js";
import { GitSha } from "./pr.js";
import { PullRequestRef, ReviewResult } from "./review.js";

const t = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const usd = z.number().nonnegative();

/** Streamed run events; `t` is milliseconds since run start. */
export const RunEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("run.started"),
    t,
    runId: z.string().min(1),
    pr: PullRequestRef,
    model: ModelId,
    engine: EngineKind,
    source: RunSource,
  }),
  z.object({
    type: z.literal("pr.loaded"),
    t,
    title: z.string().max(300),
    headSha: GitSha,
    baseSha: GitSha.optional(),
    /** Stored on the run for the posting check; absent means unknown, which counts as public. */
    repoPrivate: z.boolean().optional(),
    fileCount: count,
    additions: count,
    deletions: count,
    partial: z.boolean().default(false),
    skippedFiles: z.array(z.string().max(500)).max(500).default([]),
  }),
  z.object({
    type: z.literal("status"),
    t,
    phase: z.enum(["loading", "reviewing", "validating", "repairing"]),
    message: z.string().max(300).optional(),
  }),
  z.object({
    type: z.literal("tool.started"),
    t,
    seq: count,
    turn: count,
    tool: z.string().min(1).max(100),
    input: z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 4096, {
      message: "Tool input too large",
    }),
  }),
  z.object({
    type: z.literal("tool.finished"),
    t,
    seq: count,
    ok: z.boolean(),
    errorCode: z.string().max(100).optional(),
    durationMs: count,
    outputBytes: count,
    truncated: z.boolean().default(false),
  }),
  z.object({
    type: z.literal("usage"),
    t,
    turn: count,
    request: TokenUsage,
    total: TokenUsage,
    /** Cumulative cost of the run so far. */
    costUsd: usd,
  }),
  z.object({
    type: z.literal("result"),
    t,
    result: ReviewResult,
    repaired: z.boolean().default(false),
  }),
  z.object({
    type: z.literal("run.finished"),
    t,
    status: RunStatus,
    errorCode: RunErrorCode.optional(),
    errorMessage: z.string().max(1000).optional(),
    turns: count,
    usage: TokenUsage,
    /** Cumulative cost of the whole run. */
    costUsd: usd,
    sdkCostUsd: usd.optional(),
    /**
     * Estimated cost of a model request that was sent but cut off (cancel, time limit) before its
     * usage arrived. Not part of `costUsd`; the budget guard counts it, since it may be billed.
     */
    unsettledCostUsd: usd.optional(),
  }),
]);
export type RunEvent = z.infer<typeof RunEvent>;
