import { describe, expect, it } from "vitest";
import { handlePost } from "./handler";

const deps = {} as Parameters<typeof handlePost>[2];
const post = (headers: Record<string, string>) =>
  handlePost(
    new Request("http://localhost:3000/api/runs/x/post", { method: "POST", headers, body: "{}" }),
    "x",
    deps,
  );

describe("handlePost origin check", () => {
  it("refuses a missing or foreign Origin", async () => {
    expect((await post({})).status).toBe(403);
    expect((await post({ origin: "https://evil.example" })).status).toBe(403);
  });

  it("accepts the URL host or the Host header, then validates the body", async () => {
    expect((await post({ origin: "http://localhost:3000" })).status).toBe(400);
    const viaHost = await post({ origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" });
    expect(viaHost.status).toBe(400);
  });
});
