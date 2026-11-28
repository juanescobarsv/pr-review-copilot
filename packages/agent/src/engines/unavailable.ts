import type { EngineKind, ReviewEngine, RunEvent } from "@prc/shared";
import { ZERO_USAGE } from "../usage.js";

/** Engine that yields one failed `run.finished`; used by the not-yet-implemented live engines. */
export function unavailableEngine(kind: EngineKind, reason: string): ReviewEngine {
  return {
    kind,
    async *run(): AsyncGenerator<RunEvent> {
      yield {
        type: "run.finished",
        t: 0,
        status: "failed",
        errorCode: "engine_unavailable",
        errorMessage: reason.slice(0, 1000),
        turns: 0,
        usage: { ...ZERO_USAGE },
        costUsd: 0,
      };
    },
  };
}
