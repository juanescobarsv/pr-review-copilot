import type { RunEvent } from "./events.js";
import type { GitHubReadPort } from "./github.js";
import type { ModelId } from "./models.js";
import type { EngineKind, RunLimits } from "./run.js";
import type { GitSha } from "./pr.js";
import type { PullRequestRef } from "./review.js";
import type { Secret } from "./secret.js";

export interface ReviewEngineInput {
  runId: string;
  pr: PullRequestRef;
  headSha: GitSha;
  model: ModelId;
  /** Server or BYO key, in memory only; ignored by replay. */
  apiKey: Secret;
  /** Defaults: 12 turns, 0.75 USD, 180_000 ms. */
  limits: RunLimits;
  signal: AbortSignal;
}

export interface ReviewEngineDeps {
  /** Host-side adapter; the GitHub token never leaves this process. */
  github: GitHubReadPort;
}

export interface ReviewEngine {
  readonly kind: EngineKind;
  run(input: ReviewEngineInput, deps: ReviewEngineDeps): AsyncIterable<RunEvent>;
}
