import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EvalRunSummary } from "@prc/shared";
import { expect, it } from "vitest";
import type { Db } from "@/db/client";
import { evalRuns } from "@/db/schema";
import { describeDb, withTestDb } from "@/db/test-db";
import { getEvalSummaries } from "./evals";

const dir = resolve(__dirname, "../../../../../evals/results/fixture");
const load = (m: string) =>
  EvalRunSummary.parse(JSON.parse(readFileSync(resolve(dir, `${m}.json`), "utf8")));

function row(s: EvalRunSummary, createdAt: Date) {
  return {
    datasetVersion: s.datasetVersion,
    model: s.model,
    engine: s.engine,
    promptVersion: s.promptVersion,
    trials: s.trials,
    synthetic: s.synthetic,
    summary: s,
    createdAt,
  };
}

describeDb("getEvalSummaries", () => {
  it("returns the newest valid summary per dataset and model, skipping bad rows", async () => {
    await withTestDb(async (db) => {
      const haiku = load("claude-haiku-5-5");
      const older = { ...haiku, promptVersion: "older" };
      await db.insert(evalRuns).values([
        row(older, new Date("2026-01-01T00:00:00Z")),
        row(haiku, new Date("2026-02-01T00:00:00Z")),
        {
          ...row(load("claude-sonnet-5-5"), new Date("2026-03-01T00:00:00Z")),
          summary: { nope: true },
        },
      ]);
      const out = await getEvalSummaries(db as unknown as Db);
      expect(out).toHaveLength(1);
      expect(out[0]?.promptVersion).toBe(haiku.promptVersion);
    });
  });

  it("throws a fixed message when the query fails", async () => {
    const broken = {
      select: () => {
        throw new Error("select * from secret where token = 'x'");
      },
    } as unknown as Db;
    await expect(getEvalSummaries(broken)).rejects.toThrow("The eval results could not be loaded.");
  });
});
