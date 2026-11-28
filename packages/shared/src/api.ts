import { z } from "zod";
import { DEFAULT_MODEL, ModelId, TokenUsage } from "./models.js";
import { EngineKind, KeySource, RunErrorCode, RunSource, RunStatus } from "./run.js";
import { parsePullRequestUrl, ReviewResult } from "./review.js";
import { GitSha } from "./pr.js";
import { Secret } from "./secret.js";

const nonEmpty = z.string().min(1);

const prUrlField = z
  .string()
  .trim()
  .max(2048)
  .transform((u, ctx) => {
    const ref = parsePullRequestUrl(u);
    if (!ref) {
      ctx.addIssue({ code: "custom", message: "Not a github.com pull request URL" });
      return z.NEVER;
    }
    return `https://github.com/${ref.owner}/${ref.repo}/pull/${ref.number}`;
  });

/** A BYO key leaves the schema already wrapped, so it cannot leak through logs or JSON. */
const byoKeyField = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[\x21-\x7E]+$/, { message: "Key must be printable ASCII without spaces" })
  .transform((v) => new Secret(v));

export const ReviewRunRequest = z
  .object({
    prUrl: prUrlField.optional(),
    sampleId: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,63}$/, { message: "Invalid sample id" })
      .optional(),
    model: ModelId.default(DEFAULT_MODEL),
    keySource: KeySource.default("server"),
    byoKey: byoKeyField.optional(),
    mode: z.enum(["live", "recorded"]).default("live"),
  })
  .superRefine((r, ctx) => {
    if ((r.prUrl === undefined) === (r.sampleId === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Provide exactly one of prUrl or sampleId",
        path: ["prUrl"],
      });
    }
    if ((r.keySource === "byo") !== (r.byoKey !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "byoKey is required if and only if keySource is byo",
        path: ["byoKey"],
      });
    }
    if (r.mode === "recorded" && r.sampleId === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Recorded mode requires sampleId",
        path: ["mode"],
      });
    }
    if (r.mode === "recorded" && r.keySource !== "server") {
      ctx.addIssue({
        code: "custom",
        message: "Recorded mode does not use a BYO key",
        path: ["keySource"],
      });
    }
  });
export type ReviewRunRequestInput = z.input<typeof ReviewRunRequest>;
export type ReviewRunRequest = z.output<typeof ReviewRunRequest>;

/** One row of the tool_calls table; output text is never stored. */
export const ToolCallRecord = z.object({
  seq: z.number().int().nonnegative(),
  turn: z.number().int().nonnegative(),
  tool: z.string().min(1).max(100),
  input: z.record(z.string(), z.unknown()),
  ok: z.boolean(),
  errorCode: z.string().max(100).nullable(),
  durationMs: z.number().int().nonnegative(),
  outputBytes: z.number().int().nonnegative(),
  truncated: z.boolean(),
  startedAt: z.string(),
});
export type ToolCallRecord = z.infer<typeof ToolCallRecord>;

/** Posting state of a run (posted_reviews row). */
export const PostState = z.object({
  status: z.enum(["pending", "posted", "failed"]),
  headSha: GitSha,
  commentIdxs: z.array(z.number().int().nonnegative()),
  githubReviewId: z.number().int().nullable(),
  htmlUrl: z.string().nullable(),
  error: z.string().nullable(),
});
export type PostState = z.infer<typeof PostState>;

export const RunSummary = z.object({
  id: nonEmpty,
  prUrl: z.string(),
  owner: nonEmpty,
  repo: nonEmpty,
  prNumber: z.number().int().positive(),
  headSha: GitSha.nullable(),
  source: RunSource,
  engine: EngineKind,
  model: ModelId,
  keySource: KeySource,
  status: RunStatus,
  usage: TokenUsage,
  riskScore: z.number().int().min(0).max(100).nullable(),
  commentCount: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  latencyMs: z.number().int().nonnegative().nullable(),
  createdAt: z.string(),
});
export type RunSummary = z.infer<typeof RunSummary>;

export const RunDetail = RunSummary.extend({
  summary: z.string().nullable(),
  result: ReviewResult.nullable(),
  partial: z.boolean(),
  skippedFiles: z.array(z.string()),
  repaired: z.boolean(),
  turns: z.number().int().nonnegative(),
  sdkCostUsd: z.number().nonnegative().nullable(),
  errorCode: RunErrorCode.nullable(),
  errorMessage: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /** Ordered by seq. */
  toolCalls: z.array(ToolCallRecord),
  /** Comment idx equals the index in result.comments. */
  post: PostState.nullable(),
});
export type RunDetail = z.infer<typeof RunDetail>;

export const BudgetStatus = z.object({
  dailyBudgetUsd: z.number().nonnegative(),
  spentUsd: z.number().nonnegative(),
  reservedUsd: z.number().nonnegative(),
  /** Clamped at 0 by the budget guard; a negative value is still accepted. */
  remainingUsd: z.number(),
  runs: z.number().int().nonnegative(),
  runLimit: z.number().int().nonnegative(),
  resetAt: z.string(),
});
export type BudgetStatus = z.infer<typeof BudgetStatus>;

export const PostReviewRequest = z.object({
  commentIdxs: z
    .array(z.number().int().min(0).max(49))
    .min(1)
    .max(50)
    .refine((a) => new Set(a).size === a.length, { message: "Indexes must be unique" }),
});
export type PostReviewRequest = z.infer<typeof PostReviewRequest>;

export const PostReviewResponse = z.object({
  status: z.enum(["posted", "failed"]),
  alreadyPosted: z.boolean(),
  githubReviewId: z.number().int().nullable(),
  htmlUrl: z.string().nullable(),
  postedCommentIdxs: z.array(z.number().int().nonnegative()),
  error: z.string().nullable(),
});
export type PostReviewResponse = z.infer<typeof PostReviewResponse>;

export const ApiError = z.object({
  code: z.enum([...RunErrorCode.options, "conflict", "stale_head"]),
  message: z.string().max(1000),
  resetAt: z.string().optional(),
  /** Zod issues reduced to code, path and message; never the received input. */
  issues: z
    .array(
      z.object({
        code: z.string(),
        path: z.array(z.union([z.string(), z.number()])),
        message: z.string(),
      }),
    )
    .max(50)
    .optional(),
});
export type ApiError = z.infer<typeof ApiError>;
