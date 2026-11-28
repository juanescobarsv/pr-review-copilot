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
