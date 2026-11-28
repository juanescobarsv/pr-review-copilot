import { z } from "zod";

export const RunStatus = z.enum([
  "running",
  "succeeded",
  "failed",
  "capped",
  "timed_out",
  "invalid_output",
  "cancelled",
]);
export type RunStatus = z.infer<typeof RunStatus>;

export const KeySource = z.enum(["server", "byo"]);
export type KeySource = z.infer<typeof KeySource>;

export const RunSource = z.enum(["live", "recorded", "seed"]);
export type RunSource = z.infer<typeof RunSource>;

export const EngineKind = z.enum(["agent-sdk", "messages", "replay", "claude-cli"]);
export type EngineKind = z.infer<typeof EngineKind>;

export const RunLimits = z.object({
  maxTurns: z.number().int().positive().default(12),
  maxCostUsd: z.number().positive().default(0.75),
  timeoutMs: z.number().int().positive().default(180_000),
});
export type RunLimits = z.infer<typeof RunLimits>;
export const DEFAULT_RUN_LIMITS: RunLimits = RunLimits.parse({});

export const RunErrorCode = z.enum([
  "invalid_request",
  "budget_exceeded",
  "github_not_found",
  "github_forbidden",
  "github_rate_limited",
  "github_unavailable",
  "max_turns",
  "max_budget",
  "timeout",
  "invalid_output",
  "model_error",
  "aborted",
  "engine_unavailable",
  /** The replay engine has no recording for this PR (recordings cover the sample PRs only). */
  "no_recording",
  "orphaned",
  "internal",
]);
export type RunErrorCode = z.infer<typeof RunErrorCode>;
