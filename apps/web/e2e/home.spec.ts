import { expect, test } from "@playwright/test";

test("home page renders the app shell", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/PR Review Copilot/);

  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  for (const name of ["Dashboard", "Playground", "Evals"]) {
    await expect(nav.getByRole("link", { name })).toBeVisible();
  }
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("every response is marked noindex", async ({ request }) => {
  for (const path of ["/", "/playground", "/evals", "/does-not-exist"]) {
    const res = await request.get(path);
    expect(res.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
  }
});

test("the page asks crawlers not to index it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("dashboard lists seeded runs, filters by model and links to a run", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("budget-remaining")).toBeVisible();
  const rows = page.getByTestId("run-row");
  await expect(rows.first()).toBeVisible();
  const all = await rows.count();
  await expect(page.getByText("Seed data").first()).toBeVisible();

  await page.getByRole("link", { name: "Sonnet 5.5" }).first().click();
  await expect(page).toHaveURL(/model=claude-sonnet-5-5/);
  const sonnet = page.getByTestId("run-row");
  await expect(sonnet.first()).toBeVisible();
  expect(await sonnet.count()).toBeLessThanOrEqual(all);
  for (const cell of await sonnet.locator("td:nth-child(2)").allTextContents()) {
    expect(cell).toBe("Sonnet 5.5");
  }

  await sonnet.first().getByRole("link").click();
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});
