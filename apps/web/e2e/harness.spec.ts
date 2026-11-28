import { expect, test } from "@playwright/test";
import {
  SEED_RUNS,
  closeDb,
  getPostedReview,
  getRun,
  insertPostedReview,
  latestRun,
  resetPostedReview,
} from "./support/db";

test.afterAll(closeDb);

test("globalSetup migrated and seeded the per-checkout database", async () => {
  const run = await getRun(SEED_RUNS.couponCurrent);
  expect(run).toMatchObject({
    source: "seed",
    status: "succeeded",
    sampleId: "coupon-redemption",
    model: "claude-haiku-5-5",
  });
  expect(run?.headSha).toMatch(/^[0-9a-f]{40}$/);
  expect(run?.comments.length).toBeGreaterThanOrEqual(3);
  expect(run?.toolCalls.length).toBeGreaterThan(0);
});

test("seed handles resolve to the runs they name", async () => {
  expect((await getRun(SEED_RUNS.couponStale))?.model).toBe("claude-sonnet-5-5");
  expect((await getRun(SEED_RUNS.privateUnlisted))?.repoPrivate).toBe(true);
  expect((await getRun(SEED_RUNS.publicRepo))?.repoPrivate).toBe(false);
  expect((await getRun(SEED_RUNS.byo))?.keySource).toBe("byo");
  expect(await getRun("00000000-0000-4000-8000-000000000000")).toBeUndefined();
});

// Filters always pin `source: "seed"`: flows in other specs create live and recorded runs.
test("latestRun finds the newest seed run matching a filter", async () => {
  const coupon = await latestRun({ source: "seed", sampleId: "coupon-redemption" });
  expect(coupon?.id).toBe(SEED_RUNS.couponCurrent);
  expect((await latestRun({ source: "seed", keySource: "byo" }))?.id).toBe(SEED_RUNS.byo);
  expect(
    (await latestRun({ source: "seed", status: "capped", model: "claude-haiku-5-5" }))?.id,
  ).toBe(SEED_RUNS.maxTurnsHaiku);
});

// Uses a run no flow posts to, so it cannot disturb the posting specs.
test("posted-review helpers insert, read and reset a posting claim", async () => {
  const id = SEED_RUNS.maxTurnsHaiku;
  await resetPostedReview(id);
  expect(await getPostedReview(id)).toBeUndefined();

  await insertPostedReview(id, { headSha: "a".repeat(40), commentIdxs: [0, 2], status: "posted" });
  expect(await getPostedReview(id)).toMatchObject({
    runId: id,
    status: "posted",
    commentIdxs: [0, 2],
    attempts: 0,
  });

  await resetPostedReview(id);
  expect(await getPostedReview(id)).toBeUndefined();
});
