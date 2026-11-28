import { describe, expect, it, vi } from "vitest";
import { adminExportRoutes, toCsv } from "../src/admin/export-routes.js";

const row = { id: "o1", customerId: "c1", totalCents: 2764, createdAt: "2026-06-01T10:00:00.000Z" };

function makeHandler() {
  const listForDay = vi.fn(async () => [row]);
  const routes = adminExportRoutes({ listForDay } as never, "finance-export-token");
  return { handler: routes["GET /admin/orders/export"], listForDay };
}

const request = (query: Record<string, string>) => ({ body: null, params: {}, query });

describe("GET /admin/orders/export", () => {
  it("exports the requested day as CSV", async () => {
    const { handler, listForDay } = makeHandler();
    const res = await handler(request({ token: "finance-export-token", day: "2026-06-01" }));
    expect(res.status).toBe(200);
    expect(res.body).toBe(toCsv([row]));
    expect(listForDay).toHaveBeenCalledWith("2026-06-01");
  });

  it("rejects a wrong token", async () => {
    const { handler } = makeHandler();
    const res = await handler(request({ token: "guess", day: "2026-06-01" }));
    expect(res.status).toBe(403);
  });

  it("rejects a malformed day", async () => {
    const { handler } = makeHandler();
    const res = await handler(request({ token: "finance-export-token", day: "June 1" }));
    expect(res.status).toBe(400);
  });
});
