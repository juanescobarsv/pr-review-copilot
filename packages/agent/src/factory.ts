import type { EngineKind, ReviewEngine } from "@prc/shared";
import { createAgentSdkEngine } from "./engines/agent-sdk.js";
import {
  cliPrecisionFromEnv,
  createClaudeCliEngine,
  type ClaudeCliEngineOptions,
} from "./engines/claude-cli.js";
import { createMessagesEngine } from "./engines/messages.js";
import { ReplayEngine, type RecordingSource, type ReplayOptions } from "./replay.js";

export interface CreateEngineOptions extends ReplayOptions {
  /** For `replay`; without it the run fails with `no_recording`. */
  recording?: RecordingSource;
  /** For `claude-cli`: the second-pass critic and the post-filter. */
  cli?: Pick<ClaudeCliEngineOptions, "critic" | "precision">;
}

/** Returns the engine for `kind` (the `REVIEW_ENGINE` value). */
export function createEngine(kind: EngineKind, options: CreateEngineOptions = {}): ReviewEngine {
  switch (kind) {
    case "agent-sdk":
      return createAgentSdkEngine();
    case "messages":
      return createMessagesEngine();
    case "claude-cli":
      return createClaudeCliEngine(options.cli ?? cliPrecisionFromEnv());
    case "replay":
      return new ReplayEngine(options.recording ?? (() => null), {
        speed: options.speed,
        sampleId: options.sampleId,
      });
  }
}
