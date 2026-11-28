import { describe, expect, it } from "vitest";
import { runSuite } from "./suite.js";

// `pnpm evals`. Defaults to the zero-cost replay engine on the smoke subset; set EVAL_ENGINE,
// EVAL_MODEL, EVAL_SUBSET, EVAL_TRIALS and EVAL_MAX_USD for a live run (T27, evals.yml).
describe("eval suite", () => {
  it("scores every selected case and writes the summary", async () => {
    const outcome = await runSuite(process.env);
    if (outcome.report !== null) console.log(`${outcome.report}\n\nWrote ${outcome.file}`);
    const replay = outcome.summary?.engine === "replay";
    const cost = replay
      ? `Recorded cost $${outcome.reportedCostUsd.toFixed(4)} (replay: no API spend)`
      : `Spend $${outcome.totalCostUsd.toFixed(4)}`;
    const stop = outcome.stopped
      ? `; STOPPED (${outcome.stopReason}), skipped: ${outcome.skippedCaseIds.join(", ")}` +
        (outcome.failedCaseId === null ? "" : `; harness error in ${outcome.failedCaseId}`)
      : "";
    console.log(`${cost} over ${outcome.attempts} attempt(s)${stop}`);
    expect(outcome.summary).not.toBeNull();
    expect(outcome.stopped).toBe(false);
  });
});
