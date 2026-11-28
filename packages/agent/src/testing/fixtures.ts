import type { RunEvent } from "@prc/shared";
import { Recording } from "../recording.js";

const usage = { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 800, cacheWriteTokens: 0 };

export const sampleEvents: RunEvent[] = [
  { type: "status", t: 10, phase: "reviewing" },
  { type: "tool.started", t: 100, seq: 1, turn: 1, tool: "get_pr_diff", input: {} },
  {
    type: "tool.finished",
    t: 200,
    seq: 1,
    ok: true,
    durationMs: 100,
    outputBytes: 2048,
    truncated: false,
  },
  {
    type: "usage",
    t: 300,
    turn: 1,
    request: usage,
    total: usage,
    costUsd: 0.0004,
  },
  {
    type: "result",
    t: 400,
    result: {
      summary: "One issue found.",
      riskScore: 40,
      comments: [
        {
          path: "src/a.ts",
          line: 3,
          severity: "major",
          category: "bug",
          title: "Off by one",
          body: "The loop skips the last item.",
        },
      ],
    },
    repaired: false,
  },
  {
    type: "run.finished",
    t: 500,
    status: "succeeded",
    turns: 1,
    usage,
    costUsd: 0.0004,
  },
];

export function sampleRecording(): Recording {
  return Recording.parse({
    meta: {
      sampleId: "unit-sample",
      model: "claude-haiku-5-5",
      engine: "agent-sdk",
      capturedFrom: "synthetic",
      capturedAt: "2026-11-27",
    },
    events: sampleEvents,
  });
}
