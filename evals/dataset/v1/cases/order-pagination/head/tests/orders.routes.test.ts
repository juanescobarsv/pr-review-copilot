import { describe, expect, it, vi } from "vitest";
import { orderRoutes } from "../src/orders/routes.js";

function makeHandler() {
  const list = vi.fn(async (_customerId: string, page: number, pageSize: number) => ({
    orders: [],
    page,
    pageSize,
    total: 0,
  }));
  const routes = orderRoutes({ list } as never);
  return { handler: routes["GET /customers/:id/orders"], list };
}

const request = (query: Record<string, string>) => ({ body: null, params: { id: "c1" }, query });

describe("GET /customers/:id/orders", () => {
  it("defaults to the first page of 20", async () => {
    const { handler, list } = makeHandler();
    await handler(request({}));
    expect(list).toHaveBeenCalledWith("c1", 1, 20);
  });

  it("passes page and pageSize through", async () => {
    const { handler, list } = makeHandler();
    await handler(request({ page: "3", pageSize: "50" }));
    expect(list).toHaveBeenCalledWith("c1", 3, 50);
  });

  it("rejects page 0", async () => {
    const { handler } = makeHandler();
    const res = await handler(request({ page: "0" }));
    expect(res.status).toBe(400);
  });
});
