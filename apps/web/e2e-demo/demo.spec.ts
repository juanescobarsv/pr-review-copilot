import { expect, test } from "@playwright/test";
import { closeDb, getBudget, latestRun, SEED_RUNS } from "../e2e/support/db";

test.afterAll(closeDb);

test("banner shows on every page and the dashboard reads seeded runs", async ({ page }) => {
  for (const path of ["/", "/playground", "/evals"]) {
    await page.goto(path);
    await expect(page.getByTestId("demo-banner")).toHaveText(
      "Public demo: read-only, no live model calls",
    );
  }
  await page.goto("/");
  await expect(page.getByTestId("run-row").first()).toBeVisible();
  // By id: the newest row can be a failed run left by the main suite, which has no post panel.
  const seeded = `/runs/${SEED_RUNS.couponCurrent}`;
  await page.locator(`[data-testid="run-row"] a[href="${seeded}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${seeded}$`));
  await expect(page.getByText(/disabled in the public demo/)).toBeVisible();
});

test("the playground replays the recorded sample and writes nothing", async ({ page }) => {
  const runBefore = (await latestRun())?.id;
  const budgetBefore = await getBudget();
  await page.goto("/playground");
  await expect(page.getByTestId("demo-replay-note")).toBeVisible();
  for (const hidden of ["Mode", "Model", "API key"]) {
    await expect(page.getByLabel(hidden, { exact: true })).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Run review" }).click();
  await expect(page.getByTestId("recorded-label")).toHaveText(
    "Synthetic sample: hand-written review, replayed (no model call)",
    { timeout: 20_000 },
  );
  await expect(page.locator('article[data-severity="critical"]').first()).toBeVisible();
  await expect(page.getByTestId("run-link")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Post review" })).toHaveCount(0);
  expect((await latestRun())?.id).toBe(runBefore);
  expect(await getBudget()).toEqual(budgetBefore);
});

test("an unknown PR gets the replay-only message and no run", async ({ page, request }) => {
  const res = await request.post("/api/runs", {
    data: { prUrl: "https://github.com/octocat/hello-world/pull/1" },
  });
  expect(res.status()).toBe(422);
  expect((await res.json()).message).toMatch(/replays recorded examples only/);

  await page.goto("/playground");
  await page.getByLabel("PR URL").check();
  await page.getByLabel("Pull request URL").fill("https://github.com/octocat/hello-world/pull/1");
  await page.getByRole("button", { name: "Run review" }).click();
  await expect(page.getByText(/Replay covers the recorded sample PRs only/)).toBeVisible();
});

test("mutations are refused with 403 demo_read_only", async ({ request }) => {
  for (const [method, path] of [
    ["POST", "/api/runs/11111111-1111-4111-8111-111111111111/post"],
    ["POST", "/api/anything-new"],
    ["DELETE", "/api/runs"],
  ] as const) {
    const res = await request.fetch(path, { method, data: {} });
    expect(res.status(), `${method} ${path}`).toBe(403);
    expect(await res.json()).toEqual({ error: "demo_read_only" });
  }
});

test("an oversized body is refused before the handler", async ({ request }) => {
  const res = await request.post("/api/runs", { data: { prUrl: "x".repeat(20_000) } });
  expect(res.status()).toBe(413);
});
