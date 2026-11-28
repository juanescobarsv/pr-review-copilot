import { z } from "zod";
import { CaseId, EngineKind, ModelId, RunEvent } from "@prc/shared";

export const CapturedFrom = z.enum(["synthetic", "live"]);
export type CapturedFrom = z.infer<typeof CapturedFrom>;

export const RecordingMeta = z.object({
  sampleId: CaseId,
  model: ModelId,
  engine: EngineKind,
  /** `synthetic` recordings are hand-written fixtures (ADR-022); `live` ones come from `evals:record`. */
  capturedFrom: CapturedFrom,
  /** ISO date or timestamp. */
  capturedAt: z.iso.datetime().or(z.iso.date()),
});
export type RecordingMeta = z.infer<typeof RecordingMeta>;

/** Event types the pipeline emits itself; recordings hold engine-level events only. */
const PIPELINE_EVENTS = new Set<string>(["run.started", "pr.loaded"]);

/** A replayable engine run: engine-level events only, ending with exactly one `run.finished`. */
export const Recording = z.object({
  meta: RecordingMeta,
  events: z
    .array(RunEvent)
    .min(1)
    .max(2000)
    .superRefine((events, ctx) => {
      const issue = (message: string, path: (string | number)[] = []) =>
        ctx.addIssue({ code: "custom", message, path });

      let prevT = 0;
      events.forEach((e, i) => {
        if (PIPELINE_EVENTS.has(e.type)) issue(`${e.type} is not an engine event`, [i]);
        if (e.t < prevT) issue("t must not decrease", [i, "t"]);
        prevT = e.t;
      });

      const last = events[events.length - 1];
      const finished = events.filter((e) => e.type === "run.finished").length;
      if (finished !== 1 || last?.type !== "run.finished") {
        issue("events must end with exactly one run.finished");
      }
      const results = events.filter((e) => e.type === "result").length;
      if (results > 1) issue("at most one result event is allowed");
      if (last?.type === "run.finished" && last.status === "succeeded" && results !== 1) {
        issue("a succeeded run needs exactly one result");
      }

      const open = new Set<number>();
      const seen = new Set<number>();
      let total = [0, 0, 0, 0];
      let cost = 0;
      events.forEach((e, i) => {
        if (e.type === "tool.started") {
          if (seen.has(e.seq)) issue("duplicate tool seq", [i, "seq"]);
          seen.add(e.seq);
          open.add(e.seq);
        } else if (e.type === "tool.finished") {
          if (!open.delete(e.seq)) issue("tool.finished without a matching tool.started", [i]);
        } else if (e.type === "usage" || e.type === "run.finished") {
          const u = e.type === "usage" ? e.total : e.usage;
          const next = [u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens];
          if (next.some((n, k) => n < (total[k] ?? 0)) || e.costUsd < cost) {
            issue("cumulative usage and cost must not decrease", [i]);
          }
          total = next;
          cost = e.costUsd;
        }
      });
      if (open.size > 0) issue("tool.started without a tool.finished");
    }),
});
export type Recording = z.infer<typeof Recording>;
