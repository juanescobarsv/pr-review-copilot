import { ApiError } from "@prc/shared";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/runs/route";

const JSON_TYPE = { "content-type": "application/json" };
const send = (body: string, headers: Record<string, string> = JSON_TYPE) =>
  POST(new Request("http://localhost/api/runs", { method: "POST", body, headers }));

describe("POST /api/runs validation", () => {
  it.each([
    ["not json", "{"],
    ["wrong shape", JSON.stringify({ prUrl: "https://example.com/x" })],
    ["empty object", "{}"],
    ["oversized", JSON.stringify({ prUrl: "x".repeat(20_000) })],
  ])("answers 400 invalid_request for %s", async (_name, body) => {
    const res = await send(body);
    expect(res.status).toBe(400);
    expect(ApiError.parse(await res.json()).code).toBe("invalid_request");
  });

  it.each(["https://other.example", "null"])("refuses a request from origin %s", async (origin) => {
    const res = await send("{}", { ...JSON_TYPE, origin });
    expect(res.status).toBe(403);
    expect(ApiError.parse(await res.json()).code).toBe("invalid_request");
  });

  it.each(["text/plain", "application/x-www-form-urlencoded", ""])(
    "refuses content type %j",
    async (type) => {
      const res = await send("{}", { "content-type": type });
      expect(res.status).toBe(415);
      expect(ApiError.parse(await res.json()).code).toBe("invalid_request");
    },
  );

  it("lets the app's own origin and clients without an Origin through to validation", async () => {
    const charset = { "content-type": "application/json; charset=utf-8" };
    expect((await send("{}", { ...charset, origin: "http://localhost" })).status).toBe(400);
    expect((await send("{}")).status).toBe(400);
  });

  it("never echoes a submitted BYO key", async () => {
    const key = ["sk", "-ant-", "echo-test-key-123"].join("");
    const res = await send(
      JSON.stringify({ prUrl: "bad", keySource: "byo", byoKey: key, mode: "live" }),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(key);
  });
});
