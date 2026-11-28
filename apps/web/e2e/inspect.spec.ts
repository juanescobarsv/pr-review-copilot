import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EvalRunSummary, ModelId } from "@prc/shared";
import { DEFAULT_RESULTS_DIR, pickEvalSource, v1Models } from "../src/db/seed";
import { SEED_RUNS } from "./support/db";
import { expect, test } from "./support/fixtures";

// Flow 3: inspect. Seeded table, filter by model, open a run, trace and cost, then /evals.
test("dashboard to run detail shows the ordered trace, cost and result", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Haiku 5.5" }).first().click();
  await expect(page).toHaveURL(/model=claude-haiku-5-5/);
  const rows = page.getByTestId("run-row");
  await expect(rows.first()).toBeVisible();
  for (const cell of await rows.locator("td:nth-child(2)").allTextContents()) {
    expect(cell).toBe("Haiku 5.5");
  }

  await page.goto(`/runs/${SEED_RUNS.couponCurrent}`);
  const stats = page.getByLabel("Run statistics");
  await expect(stats).toBeVisible();
  await expect(stats.locator('[data-stat="Model"]')).toHaveText("Haiku 5.5");
  await expect(stats.locator('[data-stat="Cost"]')).toHaveText(/^\$\d/);
  await expect(stats.locator('[data-stat="Source"]')).toHaveText("Seed data");

  const calls = page.getByRole("list", { name: "Tool calls" }).getByRole("listitem");
  await expect(calls.first()).toBeVisible();
  expect(await calls.count()).toBeGreaterThan(1);
  await expect(page.getByRole("meter", { name: "Risk score" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Post review" })).toBeVisible();

  const first = page.getByRole("checkbox").first();
  await first.check();
  await expect(page.getByRole("region", { name: "Post review" })).toContainText("1 of");
});

test("an unknown run id renders the 404 page", async ({ page }) => {
  await page.goto("/runs/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText(/not found/i).first()).toBeVisible();
  await page.goto("/runs/not-a-uuid");
  await expect(page.getByText(/not found/i).first()).toBeVisible();
});

test("/evals numbers equal the result file the seed loaded", async ({ page }) => {
  const source = pickEvalSource(DEFAULT_RESULTS_DIR);
  await page.goto("/evals");
  await expect(page.getByRole("heading", { level: 1, name: "Evals" })).toBeVisible();
  await expect(page.getByText("docs/evals.md")).toBeVisible();
  const banner = page.getByTestId("synthetic-banner");
  if (source === "fixture") await expect(banner).toBeVisible();
  else await expect(banner).toHaveCount(0);

  const models = source === "v1" ? v1Models(DEFAULT_RESULTS_DIR) : ModelId.options;
  expect(models.length).toBeGreaterThan(0);
  await expect(page.locator('[data-testid^="eval-row-"]')).toHaveCount(models.length);
  for (const model of models) {
    const file = EvalRunSummary.parse(
      JSON.parse(readFileSync(join(DEFAULT_RESULTS_DIR, source, `${model}.json`), "utf8")),
    );
    const row = page.getByTestId(`eval-row-${file.datasetVersion}-${model}`);
    const cell = (k: string) => row.locator(`[data-metric="${k}"]`);
    await expect(cell("precision")).toHaveText(file.metrics.precision.toFixed(3));
    await expect(cell("recall")).toHaveText(file.metrics.recall.toFixed(3));
    await expect(cell("f1")).toHaveText(file.metrics.f1.toFixed(3));
    await expect(cell("criticalRecall")).toHaveText(file.metrics.criticalRecall.toFixed(3));
    const clean = file.metrics.cleanPasses;
    await expect(cell("cleanPasses")).toHaveText(`${clean.count} of ${clean.total}`);
  }
});
