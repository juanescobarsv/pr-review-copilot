import { ApiError } from "@prc/shared";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/runs/route";

const send = (body: string) =>
  POST(new Request("http://localhost/api/runs", { method: "POST", body }));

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

  it("never echoes a submitted BYO key", async () => {
    const key = ["sk", "-ant-", "echo-test-key-123"].join("");
    const res = await send(
      JSON.stringify({ prUrl: "bad", keySource: "byo", byoKey: key, mode: "live" }),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(key);
  });
});
