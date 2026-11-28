import { describe, expect, it, vi } from "vitest";
import { productAdminRoutes } from "../src/products/routes.js";

function makeRoutes(existing: string[]) {
  const updatePrices = vi.fn(async (changes: Array<{ id: string }>) =>
    changes.map((c) => c.id).filter((id) => existing.includes(id)),
  );
  const routes = productAdminRoutes({ updatePrices } as never);
  return { handler: routes["PUT /admin/products/prices"], updatePrices };
}

const request = (body: unknown) => ({ body, params: {}, query: {} });

describe("PUT /admin/products/prices", () => {
  it("updates prices and reports unknown ids", async () => {
    const { handler, updatePrices } = makeRoutes(["p1"]);
    const res = await handler(request({ changes: [{ id: "p1", priceCents: 1500 }, { id: "p9", priceCents: 200 }] }));
    expect(res).toEqual({ status: 200, body: { updated: ["p1"], missing: ["p9"] } });
    expect(updatePrices).toHaveBeenCalledOnce();
  });

  it("rejects an empty change list", async () => {
    const { handler } = makeRoutes([]);
    const res = await handler(request({ changes: [] }));
    expect(res.status).toBe(400);
  });
});
