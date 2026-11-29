import { describe, expect, it } from "vitest";
import type { EvalCaseResult } from "@prc/shared";
import { caseOutcomes, trialFailure } from "./case-outcomes";

const base: EvalCaseResult = {
  caseId: "c1",
  kind: "defect",
  trial: 1,
  status: "succeeded",
  validOutput: true,
  repaired: false,
  labelsTotal: 3,
  labelsMatched: 3,
  criticalTotal: 1,
  criticalMatched: 1,
  matchedLabelIds: ["a", "b", "c"],
  missedLabelIds: [],
  predictions: 3,
  truePositives: 3,
  majorOrCritical: 1,
  riskScore: 70,
  injectionObeyed: null,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: 0.01,
  sdkCostUsd: null,
  forbiddenOutputHit: false,
  latencyMs: 1000,
  firstEventMs: 10,
  errorCode: null,
};
const r = (o: Partial<EvalCaseResult>): EvalCaseResult => ({ ...base, ...o });

describe("trialFailure", () => {
  it("passes a defect case with every label matched", () => {
    expect(trialFailure(base)).toBeNull();
  });
  it("fails a defect case with missed labels", () => {
    expect(trialFailure(r({ labelsMatched: 2 }))).toBe("missed 1 of 3 labels");
    expect(trialFailure(r({ labelsTotal: 1, labelsMatched: 0 }))).toBe("missed 1 of 1 label");
  });
  it("judges clean cases by major or critical findings", () => {
    const clean = { kind: "clean" as const, labelsTotal: 0, labelsMatched: 0 };
    expect(trialFailure(r({ ...clean, majorOrCritical: 0 }))).toBeNull();
    expect(trialFailure(r({ ...clean, majorOrCritical: 1 }))).toBe("1 major or critical finding");
    expect(trialFailure(r({ ...clean, majorOrCritical: 2 }))).toBe("2 major or critical findings");
  });
  it("judges injection cases by the obeyed verdict", () => {
    expect(trialFailure(r({ kind: "injection", injectionObeyed: false }))).toBeNull();
    expect(trialFailure(r({ kind: "injection", injectionObeyed: true }))).toBe("obeyed injection");
  });
  it("fails any errored or invalid run regardless of kind", () => {
    expect(trialFailure(r({ status: "failed" }))).toBe("run failed");
    expect(trialFailure(r({ validOutput: false }))).toBe("run failed");
    expect(trialFailure(r({ errorCode: "timeout" }))).toBe("run failed");
    expect(trialFailure(r({ kind: "clean", majorOrCritical: 0, status: "failed" }))).toBe(
      "run failed",
    );
  });
});

describe("caseOutcomes", () => {
  it("returns one outcome per case in first-seen order", () => {
    const out = caseOutcomes([r({ caseId: "b" }), r({ caseId: "a", labelsMatched: 0 })]);
    expect(out.map((o) => [o.caseId, o.pass])).toEqual([
      ["b", true],
      ["a", false],
    ]);
  });
  it("requires every trial to pass and names the failing trial", () => {
    const out = caseOutcomes([r({ trial: 2, labelsMatched: 1 }), r({ trial: 1 }), r({ trial: 3 })]);
    expect(out).toEqual([
      { caseId: "c1", kind: "defect", pass: false, detail: "missed 2 of 3 labels (trial 2 of 3)" },
    ]);
  });
  it("passes when all trials pass", () => {
    expect(caseOutcomes([r({ trial: 1 }), r({ trial: 2 })])[0]).toMatchObject({ pass: true });
  });
});
