import { describe, expect, it } from "vitest";
import { CaseId, EvalCase, EvalLabel } from "./evals.js";

const label = {
  id: "l1",
  path: "a.ts",
  startLine: 3,
  endLine: 4,
  severity: "major",
  categories: ["bug"],
  description: "d",
};
const base = {
  id: "c1",
  pr: { number: 1, title: "T", body: null },
  flags: { sample: false, smoke: false, sandbox: false },
  labels: [label],
};

describe("CaseId", () => {
  it.each(["", "a/b", "../x", "Bad", "-x", "a".repeat(65)])("rejects %j", (id) => {
    expect(CaseId.safeParse(id).success).toBe(false);
  });
  it("accepts a slug", () => {
    expect(CaseId.safeParse("coupon-redemption").success).toBe(true);
  });
});

describe("EvalLabel and EvalCase", () => {
  it("rejects an inverted range and empty categories", () => {
    expect(EvalLabel.safeParse({ ...label, endLine: 2 }).success).toBe(false);
    expect(EvalLabel.safeParse({ ...label, categories: [] }).success).toBe(false);
  });
  it("applies defaults and rejects bad ids", () => {
    const parsed = EvalCase.parse(base);
    expect(parsed.deleted).toEqual([]);
    expect(parsed.comments).toEqual([]);
    expect(parsed.pathAuthors).toEqual({});
    expect(EvalCase.safeParse({ ...base, id: "../x" }).success).toBe(false);
  });
});
