import type { RunSummary } from "@prc/shared";

/**
 * How a run's origin is shown. Every committed recording is hand-written (`capturedFrom:
 * "synthetic"`, ADR-022), so a replayed run is never presented as a captured model run. A test ties
 * these labels to the recordings: capturing a real one fails it until the labels change.
 */
export const SOURCE_LABEL: Record<RunSummary["source"], string> = {
  seed: "Seed data",
  recorded: "Synthetic sample",
  live: "Live",
};

export const REPLAY_LABEL = "Synthetic sample: hand-written review, replayed (no model call)";
