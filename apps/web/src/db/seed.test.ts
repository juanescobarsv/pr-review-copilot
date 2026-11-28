import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, eq } from "drizzle-orm";
import { computeCostUsd, EvalRunSummary, GitSha, ModelId } from "@prc/shared";
import { afterAll, describe, expect, it } from "vitest";
import { getSample } from "@/server/samples";
import { DEFAULT_RESULTS_DIR, pickEvalSource, seedDatabase, v1Models } from "./seed";
import {
  COUPON_SAMPLE_ID,
  SEED_RUN_IDS,
  SEED_RUN_KEYS,
  seedRunSpecs,
  seedUuid,
} from "./seed-data/runs";
import { evalRuns, reviewComments, reviewRuns, toolCalls } from "./schema";
import { describeDb, withTestDb } from "./test-db";

const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A copy of the shipped fixture results, so tests can add a `v1` set beside it. */
function resultsCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), "prc-results-"));
  tmpDirs.push(dir);
  cpSync(join(DEFAULT_RESULTS_DIR, "fixture"), join(dir, "fixture"), { recursive: true });
  return dir;
}

function writeV1(dir: string, models: readonly string[] = ModelId.options): void {
  mkdirSync(join(dir, "v1"), { recursive: true });
  for (const model of models) {
    const raw = readFileSync(join(DEFAULT_RESULTS_DIR, "fixture", `${model}.json`), "utf8");
    const s = EvalRunSummary.parse(JSON.parse(raw));
    const real = { ...s, datasetVersion: "v1", synthetic: false };
    writeFileSync(join(dir, "v1", `${model}.json`), JSON.stringify(real));
  }
}

describe("seed data definitions", () => {
  const specs = seedRunSpecs();

  it("defines 12 runs with unique keys and 40-hex SHAs", () => {
    expect(specs).toHaveLength(12);
    expect(new Set(specs.map((s) => s.key)).size).toBe(12);
    for (const s of specs) {
      if (s.headSha !== undefined) expect(GitSha.safeParse(s.headSha).success).toBe(true);
    }
    expect(new Set(specs.map((s) => seedUuid(`run:${s.key}`))).size).toBe(12);
    expect(seedUuid("a")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("exposes a named handle for every run", () => {
    expect(new Set(Object.values(SEED_RUN_KEYS))).toEqual(new Set(specs.map((s) => s.key)));
    expect(new Set(Object.values(SEED_RUN_IDS)).size).toBe(12);
    expect(SEED_RUN_IDS.couponCurrent).toBe(seedUuid("run:coupon-current-haiku"));
  });

  it("covers both models, the three statuses and the privacy cases", () => {
    expect(new Set(specs.map((s) => s.model))).toEqual(new Set(ModelId.options));
    expect(new Set(specs.map((s) => s.status))).toEqual(new Set(["succeeded", "failed", "capped"]));
    expect(specs.some((s) => !s.repoPrivate)).toBe(true);
    expect(specs.some((s) => s.repoPrivate && s.owner === "acme-internal")).toBe(true);
    expect(specs.some((s) => s.keySource === "byo")).toBe(true);
  });

  it("keeps only the coupon runs on the allowlisted fixture repo", () => {
    const sandbox = specs.filter((s) => s.owner === "juanescobarsv" && s.repo === "prc-sandbox");
    expect(sandbox.map((s) => s.sampleId)).toEqual([COUPON_SAMPLE_ID, COUPON_SAMPLE_ID]);
  });

  it("tracks the current fixture head for one coupon run and a different SHA for the stale one", () => {
    const sample = getSample(COUPON_SAMPLE_ID);
    const coupon = specs.filter((s) => s.sampleId === COUPON_SAMPLE_ID);
    expect(coupon).toHaveLength(2);
    expect(coupon.filter((s) => s.headSha === sample?.headSha)).toHaveLength(1);
    const stale = coupon.find((s) => s.headSha !== sample?.headSha);
    expect(GitSha.safeParse(stale?.headSha).success).toBe(true);
  });
});

describe("eval result sources", () => {
  it("falls back to fixture and prefers v1 as soon as one model has a real file", () => {
    const dir = resultsCopy();
    expect(pickEvalSource(dir)).toBe("fixture");
    expect(v1Models(dir)).toEqual([]);
    writeV1(dir, ["claude-haiku-5-5"]);
    expect(pickEvalSource(dir)).toBe("v1");
    expect(v1Models(dir)).toEqual(["claude-haiku-5-5"]);
    writeV1(dir);
    expect(v1Models(dir)).toEqual([...ModelId.options]);
  });

  it("ships the real Haiku baseline as a non-synthetic v1 result", () => {
    expect(pickEvalSource(DEFAULT_RESULTS_DIR)).toBe("v1");
    const raw = readFileSync(join(DEFAULT_RESULTS_DIR, "v1", "claude-haiku-5-5.json"), "utf8");
    const s = EvalRunSummary.parse(JSON.parse(raw));
    expect(s.synthetic).toBe(false);
    expect(s.datasetVersion).toBe("v1");
  });

  it("ships a synthetic fixture set that parses for both models", () => {
    for (const model of ModelId.options) {
      const raw = readFileSync(join(DEFAULT_RESULTS_DIR, "fixture", `${model}.json`), "utf8");
      const s = EvalRunSummary.parse(JSON.parse(raw));
      expect(s.synthetic).toBe(true);
      expect(s.model).toBe(model);
    }
  });
});

describeDb("seedDatabase", () => {
  const now = new Date("2026-11-27T12:00:00Z");

  it("loads the demo data and is idempotent", async () => {
    await withTestDb(async (db) => {
      const first = await seedDatabase(db, { now });
      const second = await seedDatabase(db, { now });
      expect(second).toEqual(first);
      const realModels = v1Models(DEFAULT_RESULTS_DIR);
      expect(first).toMatchObject({ runs: 12, evalRuns: realModels.length, evalSource: "v1" });

      const runs = await db.select().from(reviewRuns);
      expect(runs).toHaveLength(12);
      expect(runs.every((r) => r.source === "seed")).toBe(true);
      expect(new Set(runs.map((r) => r.status))).toEqual(
        new Set(["succeeded", "failed", "capped"]),
      );
      for (const r of runs) expect(GitSha.safeParse(r.headSha).success).toBe(true);

      // Costs are exactly `computeCostUsd` per request (ADR-023), to the stored 6 decimals.
      for (const spec of seedRunSpecs()) {
        const row = runs.find((r) => r.id === seedUuid(`run:${spec.key}`));
        expect(row?.costUsd, spec.key).toBe(computeCostUsd(spec.model, spec.requests).toFixed(6));
      }

      const sample = getSample(COUPON_SAMPLE_ID);
      const coupon = runs.filter((r) => r.sampleId === COUPON_SAMPLE_ID);
      expect(coupon.map((r) => r.headSha === sample?.headSha).sort()).toEqual([false, true]);

      const [c] = await db.select({ n: count() }).from(reviewComments);
      const [t] = await db.select({ n: count() }).from(toolCalls);
      expect(c?.n).toBe(first.comments);
      expect(t?.n).toBe(first.toolCalls);
      expect(first.comments).toBeGreaterThan(8);

      const evals = await db.select().from(evalRuns);
      expect(evals).toHaveLength(realModels.length);
      expect(evals.every((e) => !e.synthetic && e.datasetVersion === "v1")).toBe(true);
      expect(new Set(evals.map((e) => e.model))).toEqual(new Set(realModels));
    });
  });

  it("only replaces its own rows", async () => {
    await withTestDb(async (db) => {
      const [other] = await db
        .insert(reviewRuns)
        .values({
          prUrl: "https://github.com/a/b/pull/1",
          owner: "a",
          repo: "b",
          prNumber: 1,
          engine: "agent-sdk",
          model: "claude-haiku-5-5",
        })
        .returning({ id: reviewRuns.id });
      await seedDatabase(db);
      await seedDatabase(db);
      const rows = await db
        .select()
        .from(reviewRuns)
        .where(eq(reviewRuns.id, other?.id ?? ""));
      expect(rows).toHaveLength(1);
      const [all] = await db.select({ n: count() }).from(reviewRuns);
      expect(all?.n).toBe(13);
    });
  });

  it("forces fixture results to synthetic even when the file says otherwise", async () => {
    await withTestDb(async (db) => {
      const dir = resultsCopy();
      for (const model of ModelId.options) {
        const file = join(dir, "fixture", `${model}.json`);
        const s = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
        writeFileSync(file, JSON.stringify({ ...s, synthetic: false }));
      }
      await seedDatabase(db, { now, resultsDir: dir });
      const evals = await db.select().from(evalRuns);
      expect(evals).toHaveLength(2);
      expect(evals.every((e) => e.synthetic)).toBe(true);
    });
  });

  it("switches from fixture to v1 without leaving a synthetic row behind", async () => {
    await withTestDb(async (db) => {
      const dir = resultsCopy();
      expect(await seedDatabase(db, { now, resultsDir: dir })).toMatchObject({
        evalSource: "fixture",
      });
      expect((await db.select().from(evalRuns)).every((e) => e.synthetic)).toBe(true);

      writeV1(dir);
      expect(await seedDatabase(db, { now, resultsDir: dir })).toMatchObject({
        evalSource: "v1",
        evalRuns: 2,
      });
      const evals = await db.select().from(evalRuns);
      expect(evals).toHaveLength(2);
      expect(evals.every((e) => !e.synthetic && e.datasetVersion === "v1")).toBe(true);
    });
  });

  it("shows only the real rows when v1 covers some models, never mixing in synthetic ones", async () => {
    await withTestDb(async (db) => {
      const dir = resultsCopy();
      await seedDatabase(db, { now, resultsDir: dir });
      writeV1(dir, ["claude-haiku-5-5"]);
      expect(await seedDatabase(db, { now, resultsDir: dir })).toMatchObject({
        evalSource: "v1",
        evalRuns: 1,
      });
      const evals = await db.select().from(evalRuns);
      expect(evals.map((e) => [e.model, e.synthetic])).toEqual([["claude-haiku-5-5", false]]);
    });
  });
});
