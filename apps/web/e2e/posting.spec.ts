import { REFUSAL_MESSAGES } from "../src/server/posting/reasons";
import { closeDb, getPostedReview, resetPostedReview, SEED_RUNS } from "./support/db";
import { expect, test } from "./support/fixtures";

// Flow 2: post. Fixture writer only (GITHUB_ADAPTER=fixture): nothing leaves the process.
test.afterAll(closeDb);

interface Payload {
  event?: string;
  comments?: unknown[];
}

test.describe("posting a review", () => {
  // These tests share one seeded run and one posted_reviews row.
  test.describe.configure({ mode: "serial" });
  const runId = SEED_RUNS.couponCurrent;

  test.beforeAll(() => resetPostedReview(runId));
  test.afterAll(() => resetPostedReview(runId));

  test("posts only the selected comments, once, and a second click is a no-op", async ({
    page,
  }) => {
    await page.goto(`/runs/${runId}`);
    const panel = page.getByRole("region", { name: "Post review" });
    await expect(panel).toBeVisible();
    await page.getByRole("button", { name: "Select all" }).click();
    const boxes = page.getByRole("checkbox", { name: /^Post comment:/ });
    const total = await boxes.count();
    expect(total).toBeGreaterThan(1);
    await boxes.last().uncheck();
    await expect(panel).toContainText(`${total - 1} of ${total} comments selected`);

    // A double click must still post exactly once.
    await page.getByRole("button", { name: "Post review" }).dblclick();
    await expect(page.getByTestId("post-state")).toHaveAttribute("data-state", "posted");
    await expect(panel).toContainText(`Posted ${total - 1} comments`);
    await expect(page.getByRole("link", { name: "View on GitHub" })).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\//,
    );

    const row = await getPostedReview(runId);
    expect(row?.status).toBe("posted");
    expect(row?.commentIdxs).toEqual(Array.from({ length: total - 1 }, (_, i) => i));
    const payload = row?.payload as Payload;
    expect(payload.event).toBe("COMMENT");
    expect(payload.comments).toHaveLength(total - 1);
    const reviewId = row?.githubReviewId;
    expect(reviewId).not.toBeNull();

    // Posting again (here through the route, the button is gone) is idempotent.
    const again = await page.request.post(`/api/runs/${runId}/post`, {
      data: { commentIdxs: [0] },
      headers: { origin: new URL(page.url()).origin },
    });
    expect(again.status()).toBe(200);
    expect(await again.json()).toMatchObject({ ok: true, alreadyPosted: true });
    expect((await getPostedReview(runId))?.githubReviewId).toBe(reviewId);

    // A reload shows the stored posted state with the count.
    await page.reload();
    await expect(page.getByRole("region", { name: "Post review" })).toContainText(
      `Posted ${total - 1} comments`,
    );
    await expect(page.getByRole("button", { name: "Post review" })).toHaveCount(0);
  });
});

test("a run on a non-allowlisted repo shows the button disabled with the reason", async ({
  page,
}) => {
  for (const id of [SEED_RUNS.publicRepo, SEED_RUNS.privateUnlisted]) {
    await page.goto(`/runs/${id}`);
    await page.getByRole("button", { name: "Select all" }).click();
    await expect(page.getByRole("button", { name: "Post review" })).toBeDisabled();
    await expect(page.getByTestId("post-disabled-reason")).toHaveText(
      REFUSAL_MESSAGES.not_allowlisted,
    );
  }
});

test("the stale-head run is blocked and asks for a re-run", async ({ page }) => {
  await page.goto(`/runs/${SEED_RUNS.couponStale}`);
  await page.getByRole("button", { name: "Select all" }).click();
  await page.getByRole("button", { name: "Post review" }).click();
  await expect(page.getByTestId("post-refusal")).toHaveText(REFUSAL_MESSAGES.stale_head);
  await expect(page.getByTestId("post-refusal")).toContainText("Re-run the review");
  expect((await getPostedReview(SEED_RUNS.couponStale))?.status).not.toBe("posted");
});
