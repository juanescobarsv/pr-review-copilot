import { describe, expect, it, vi } from "vitest";
import { requireObjectBody } from "../src/http.js";
import { orderRoutes } from "../src/orders/routes.js";

const request = (body: unknown) => ({ body, params: {}, query: {} });

describe("requireObjectBody", () => {
  it("returns an object body", () => {
    expect(requireObjectBody(request({ a: 1 }))).toEqual({ a: 1 });
  });

  it.each([null, undefined, [], "text", 42])("rejects %j", (body) => {
    expect(() => requireObjectBody(request(body))).toThrow(/JSON object/);
  });
});

describe("POST /orders", () => {
  const create = vi.fn(async () => ({ id: "o1" }));
  const routes = orderRoutes({ create, list: vi.fn() } as never);

  it("answers 400 for a missing body", async () => {
    const res = await routes["POST /orders"](request(null));
    expect(res.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });

  it("answers 400 without items", async () => {
    const res = await routes["POST /orders"](request({ customerId: "c1", items: [] }));
    expect(res).toEqual({ status: 400, body: { error: "customerId and items are required" } });
  });

  it("creates the order", async () => {
    const res = await routes["POST /orders"](
      request({ customerId: "c1", items: [{ productId: "p1", quantity: 1 }] }),
    );
    expect(res.status).toBe(201);
  });
});
