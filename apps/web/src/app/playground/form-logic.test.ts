import { describe, expect, it } from "vitest";
import { buildRequest, type PlaygroundForm } from "./form-logic";

const base: PlaygroundForm = {
  source: "sample",
  prUrl: "",
  sampleId: "coupon-redemption",
  model: "claude-haiku-5-5",
  keySource: "server",
  byoKey: "",
  mode: "recorded",
};

describe("buildRequest", () => {
  it("builds a recorded sample request", () => {
    expect(buildRequest(base)).toEqual({
      ok: true,
      input: {
        sampleId: "coupon-redemption",
        model: "claude-haiku-5-5",
        keySource: "server",
        mode: "recorded",
      },
    });
  });

  it("returns the Zod message for an invalid URL", () => {
    const r = buildRequest({ ...base, source: "url", prUrl: "https://example.com/x" });
    expect(r).toEqual({ ok: false, errors: ["Not a github.com pull request URL"] });
  });

  it("requires a key for BYO and never echoes it", () => {
    const secret = ["not", "a", "real", "key"].join("-");
    const live = { ...base, mode: "live", keySource: "byo" } as const;
    expect(buildRequest({ ...live, byoKey: "" }).ok).toBe(false);
    const bad = buildRequest({ ...live, byoKey: `${secret} x` });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad)).not.toContain(secret);
    expect(buildRequest({ ...live, byoKey: secret })).toMatchObject({
      ok: true,
      input: { keySource: "byo", byoKey: secret, mode: "live" },
    });
  });

  it("forces the server key for recorded mode and live mode for URLs", () => {
    expect(buildRequest({ ...base, keySource: "byo", byoKey: "abc" })).toMatchObject({
      ok: true,
      input: { keySource: "server" },
    });
    const url = buildRequest({ ...base, source: "url", prUrl: "https://github.com/a/b/pull/1" });
    expect(url).toMatchObject({ ok: true, input: { mode: "live" } });
  });
});
