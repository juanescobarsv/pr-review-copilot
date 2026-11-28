import { describe, expect, it, vi } from "vitest";
import { customerRoutes } from "../src/customers/routes.js";

const ada = { id: "c1", email: "ada@example.com", name: "Ada" };

function lookup(query: Record<string, string>, found = true) {
  const findByEmail = vi.fn(async () => (found ? ada : null));
  const routes = customerRoutes({ findByEmail } as never);
  return routes["GET /customers/lookup"]({ body: null, params: {}, query });
}

describe("GET /customers/lookup", () => {
  it("returns the customer", async () => {
    expect(await lookup({ email: "ada@example.com" })).toEqual({ status: 200, body: ada });
  });

  it("requires an email", async () => {
    expect((await lookup({})).status).toBe(400);
  });

  it("answers 404 for an unknown email", async () => {
    expect((await lookup({ email: "nobody@example.com" }, false)).status).toBe(404);
  });
});
