import { expect as pwExpect, type Page } from "@playwright/test";
import { closeDb, exhaustBudget, getRun, waitForBudgetSettled } from "./support/db";
import { expect, test } from "./support/fixtures";

test.afterAll(closeDb);

async function runIdOf(page: Page): Promise<string> {
  const href = await page.getByTestId("run-link").getAttribute("href");
  return (href ?? "").replace("/runs/", "");
}

async function chooseLive(page: Page) {
  await page.getByLabel("Mode", { exact: true }).selectOption("live");
}

test("recorded sample shows the trace, a critical comment and a stored run", async ({ page }) => {
  await page.goto("/playground");
  await pwExpect(page.getByText("Today's budget")).toBeVisible();
  await page.getByRole("button", { name: "Run review" }).click();
  // The first progress text appears within 2 s of the click.
  await pwExpect(
    page.getByRole("status").filter({ hasText: /Connecting|Loading|Reviewing|Finished/ }),
  ).toBeVisible({ timeout: 2_000 });
  await pwExpect(page.getByTestId("recorded-label")).toBeVisible({ timeout: 20_000 });
  const calls = page.getByRole("list", { name: "Tool calls" }).getByRole("listitem");
  expect(await calls.count()).toBeGreaterThanOrEqual(3);
  const critical = page.locator('article[data-severity="critical"]');
  await pwExpect(critical.first()).toBeVisible();
  await pwExpect(critical.first()).toHaveAttribute("aria-label", /src\/coupons\/repository\.ts:9/);
  await pwExpect(page.getByRole("region", { name: "Post review" })).toBeVisible();
  const row = await getRun(await runIdOf(page));
  expect(row).toMatchObject({ source: "recorded", status: "succeeded" });
});

test("an invalid URL shows the Zod error and starts no run", async ({ page }) => {
  await page.goto("/playground");
  await page.getByLabel("PR URL").check();
  await page.getByLabel("Pull request URL").fill("https://example.com/x");
  await page.getByRole("button", { name: "Run review" }).click();
  await pwExpect(page.getByRole("alert", { name: "Form errors" })).toContainText(
    "Not a github.com pull request URL",
  );
  await pwExpect(page.getByRole("region", { name: "Run trace" })).toHaveCount(0);
});

test.describe("budget", { tag: "@budget" }, () => {
  test("an exhausted budget blocks the run and offers a BYO key", async ({ page, budget }) => {
    await exhaustBudget("usd");
    await page.goto("/playground");
    await chooseLive(page);
    await page.getByRole("button", { name: "Run review" }).click();
    await pwExpect(page.getByRole("alert").filter({ hasText: "budget is used up" })).toBeVisible();
    await page.getByRole("button", { name: "Use my own key" }).click();
    await pwExpect(page.getByLabel("Anthropic API key")).toBeFocused();
    expect((await budget.get()).runs).toBe(0);
  });

  test("a BYO run is labelled byo and leaves the budget unchanged", async ({ page, budget }) => {
    const before = await budget.get();
    await page.goto("/playground");
    await chooseLive(page);
    await page.getByLabel("Bring my own key").check();
    await page.getByLabel("Anthropic API key").fill(["e2e", "byo", "key", "0001"].join("-"));
    await page.getByRole("button", { name: "Run review" }).click();
    await pwExpect(page.getByTestId("run-link")).toBeVisible({ timeout: 20_000 });
    const row = await getRun(await runIdOf(page));
    expect(row).toMatchObject({ keySource: "byo", status: "succeeded" });
    await waitForBudgetSettled();
    const after = await budget.get();
    expect(after.spentUsd).toBe(before.spentUsd);
    expect(after.runs).toBe(before.runs);
    const stored = await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
    );
    expect(stored).not.toContain("e2e-byo-key");
  });
});
