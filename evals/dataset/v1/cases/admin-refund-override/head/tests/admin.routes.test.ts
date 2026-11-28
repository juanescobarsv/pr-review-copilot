import { describe, expect, it, vi } from "vitest";
import { adminRoutes } from "../src/admin/routes.js";

function forceRefund(query: Record<string, string>, rowCount = 1) {
  const db = { query: vi.fn(async () => ({ rows: [], rowCount })) };
  const routes = adminRoutes(db);
  return routes["POST /admin/orders/:id/force-refund"]({ body: null, params: { id: "o1" }, query });
}

describe("force refund", () => {
  it("refunds an order for an admin", async () => {
    expect(await forceRefund({ debug: "1" })).toEqual({
      status: 200,
      body: { id: "o1", refunded: true },
    });
  });

  it("answers 404 for an unknown order", async () => {
    expect((await forceRefund({ debug: "1" }, 0)).status).toBe(404);
  });

  it("rejects a request without credentials", async () => {
    expect((await forceRefund({})).status).toBe(403);
  });
});
