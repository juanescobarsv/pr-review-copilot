import { ApiError } from "@prc/shared";
import { closeDb, exhaustBudget, getBudget, getRun, waitForBudgetSettled } from "./support/db";
import { expect, test } from "./support/fixtures";

test.afterAll(closeDb);

const post = (data: unknown) => ({ data: data as object });

interface Frame {
  event: string;
  data: { type?: string; status?: string; costUsd?: number; runId?: string };
}

function frames(body: string): Frame[] {
  return body
    .split("\n\n")
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      return event && data ? { event, data: JSON.parse(data) as Frame["data"] } : undefined;
    })
    .filter((f): f is Frame => f !== undefined);
}

test("POST /api/runs rejects an invalid body with 400 and Zod issues", async ({ request }) => {
  const res = await request.post("/api/runs", post({ prUrl: "https://example.com/x" }));
  expect(res.status()).toBe(400);
  const body = ApiError.parse(await res.json());
  expect(body.code).toBe("invalid_request");
  expect(body.issues?.length).toBeGreaterThan(0);
});

test("recorded mode streams the coupon recording at zero cost and stores the run", async ({
  request,
}) => {
  const res = await request.post(
    "/api/runs",
    post({ sampleId: "coupon-redemption", mode: "recorded" }),
  );
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/event-stream");
  const events = frames(await res.text()).filter((f) => f.event !== "heartbeat");
  expect(events[0]?.data.type).toBe("run.started");
  expect(events.some((f) => f.data.type === "pr.loaded")).toBe(true);
  const last = events.at(-1)?.data;
  expect(last).toMatchObject({ type: "run.finished", status: "succeeded", costUsd: 0 });
  const runId = res.headers()["x-run-id"] ?? "";
  await expect
    .poll(async () => (await getRun(runId))?.status, { timeout: 10_000 })
    .toBe("succeeded");
  expect(await getRun(runId)).toMatchObject({ source: "recorded", keySource: "server" });
});

test.describe("budget", { tag: "@budget" }, () => {
  test("a live server-key run reserves, spends the recorded cost and releases", async ({
    request,
    budget,
  }) => {
    const res = await request.post("/api/runs", post({ sampleId: "coupon-redemption" }));
    expect(res.status()).toBe(200);
    const events = frames(await res.text());
    const fin = events.at(-1)?.data;
    expect(fin).toMatchObject({ type: "run.finished", status: "succeeded" });
    await waitForBudgetSettled();
    const row = await budget.get();
    expect(row.reservedUsd).toBe(0);
    expect(row.runs).toBe(1);
    expect(row.spentUsd).toBeCloseTo(fin?.costUsd ?? -1, 5);
    expect(row.spentUsd).toBeGreaterThan(0);
  });

  test("an exhausted budget answers 429 with resetAt and starts no run", async ({
    request,
    budget,
  }) => {
    await exhaustBudget("usd");
    const res = await request.post("/api/runs", post({ sampleId: "coupon-redemption" }));
    expect(res.status()).toBe(429);
    const body = ApiError.parse(await res.json());
    expect(body.code).toBe("budget_exceeded");
    expect(body.resetAt).toBeTruthy();
    expect((await getBudget()).spentUsd).toBe((await budget.get()).spentUsd);
  });
});
