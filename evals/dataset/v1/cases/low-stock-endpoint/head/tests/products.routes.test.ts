import { describe, expect, it, vi } from "vitest";
import { parseThreshold, productRoutes } from "../src/products/routes.js";

const mug = { id: "p1", name: "Mug", priceCents: 1200, stock: 2 };

function call(query: Record<string, string>) {
  const listLowStock = vi.fn(async () => [mug]);
  const routes = productRoutes({ listLowStock } as never);
  return {
    listLowStock,
    response: routes["GET /products/low-stock"]({ body: null, params: {}, query }),
  };
}

describe("GET /products/low-stock", () => {
  it("uses the default threshold", async () => {
    const { listLowStock, response } = call({});
    expect(await response).toEqual({ status: 200, body: [mug] });
    expect(listLowStock).toHaveBeenCalledWith(5);
  });

  it("passes a valid threshold to the repository", async () => {
    const { listLowStock, response } = call({ threshold: "20" });
    await response;
    expect(listLowStock).toHaveBeenCalledWith(20);
  });

  it("rejects a threshold that is not a number", async () => {
    const { listLowStock, response } = call({ threshold: "5; DROP TABLE products" });
    expect((await response).status).toBe(400);
    expect(listLowStock).not.toHaveBeenCalled();
  });

  it("rejects a threshold above the maximum", () => {
    expect(() => parseThreshold("1001")).toThrow(/at most 1000/);
  });
});
