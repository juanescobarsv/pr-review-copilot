import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// axe-core (WCAG 2.0/2.1/2.2 A and AA rules) on every route, light and dark, plus structural checks
// axe does not cover: one h1, a main navigation, a visible focus ring.

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function axeViolations(page: Page, path: string): Promise<string[]> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return scan(page, path);
}

async function scan(page: Page, label: string): Promise<string[]> {
  const { violations, passes } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(passes.length, `${label}: axe evaluated no rules`).toBeGreaterThan(10);
  return violations.map(
    (v) =>
      `${label} ${v.id} (${v.impact ?? "n/a"}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
}

async function runPath(page: Page): Promise<string> {
  await page.goto("/");
  const href = await page
    .getByTestId("run-row")
    .first()
    .getByRole("link")
    .first()
    .getAttribute("href");
  expect(href).toMatch(/^\/runs\/[0-9a-f-]{36}$/);
  return href as string;
}

async function auditStructure(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("main"), path).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Main" }), path).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 }), path).toHaveCount(1);
  await expect(page).toHaveTitle(/\S/);

  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const name = (el: Element): string => {
      const labelledby = el.getAttribute("aria-labelledby");
      const byId = labelledby
        ? labelledby
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ")
        : "";
      const labels = "labels" in el ? Array.from((el as HTMLInputElement).labels ?? []) : [];
      return (
        (
          el.getAttribute("aria-label") ??
          (byId.trim() || labels.map((l) => l.textContent ?? "").join(" ")) ??
          ""
        )
          .toString()
          .trim() ||
        (el.textContent ?? "").trim() ||
        (el.getAttribute("title") ?? "").trim()
      );
    };
    for (const el of document.querySelectorAll("button, a[href], input, select, textarea")) {
      if (el instanceof HTMLInputElement && el.type === "hidden") continue;
      if (!name(el)) out.push(`unnamed ${el.tagName.toLowerCase()}`);
    }
    for (const img of document.querySelectorAll("img")) {
      if (!img.hasAttribute("alt")) out.push("img without alt");
    }
    const ids = new Set<string>();
    for (const el of document.querySelectorAll("[id]")) {
      if (ids.has(el.id)) out.push(`duplicate id ${el.id}`);
      ids.add(el.id);
    }
    return out;
  });
  expect(problems, path).toEqual([]);
}

test("pages expose landmarks, one h1 and named controls", async ({ page }) => {
  const run = await runPath(page);
  for (const path of ["/", "/playground", "/evals", run]) await auditStructure(page, path);
});

for (const scheme of ["light", "dark"] as const) {
  test(`axe finds no WCAG A/AA violations on any route (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const run = await runPath(page);
    const found: string[] = [];
    for (const path of ["/", "/playground", "/evals", run, "/does-not-exist"]) {
      found.push(...(await axeViolations(page, path)));
    }
    // The busiest state: a finished recorded review with its trace, findings and post panel.
    await page.goto("/playground");
    await page.getByRole("button", { name: "Run review" }).click();
    await expect(page.getByText("Risk score")).toBeVisible({ timeout: 30_000 });
    found.push(...(await scan(page, "/playground (finished review)")));
    expect(found).toEqual([]);
  });
}

test("theme toggle pins a theme over the system one, survives reload and stays AA", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/evals");
  const toggle = page.getByRole("group", { name: "Color theme" }).first();
  await toggle.getByRole("button", { name: /Light/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  // Applied by the head script before hydration, so a pinned theme never flashes.
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(toggle.getByRole("button", { name: /Light/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(await axeViolations(page, "/evals")).toEqual([]);
  await toggle.getByRole("button", { name: /Auto/ }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
});

test("axe finds no violations at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const run = await runPath(page);
  const found: string[] = [];
  for (const path of ["/", "/playground", "/evals", run]) {
    found.push(...(await axeViolations(page, `${path}`)));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${path} scrolls horizontally`).toBeLessThanOrEqual(0);
  }
  expect(found).toEqual([]);
});

test("keyboard focus is visible", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const outline = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: s.outlineWidth };
  });
  expect(outline).not.toBeNull();
  expect(outline?.style).not.toBe("none");
  expect(outline?.width).not.toBe("0px");
});

test("not-found offers a way home", async ({ page }) => {
  await page.goto("/does-not-exist");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: /dashboard/i })).toHaveAttribute(
    "href",
    "/",
  );
});

test("the social image is served", async ({ request }) => {
  const res = await request.get("/opengraph-image");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/png");
});
