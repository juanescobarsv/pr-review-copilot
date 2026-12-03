import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../next.config";

describe("next.config headers", () => {
  it("sends X-Robots-Tag noindex, nofollow for every path", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const rule = rules.find((r) => r.headers.some((h) => h.key === "X-Robots-Tag"));
    expect(rule?.source).toBe("/:path*");
    expect(rule?.has).toBeUndefined();
    expect(rule?.missing).toBeUndefined();
    expect(rule?.headers).toContainEqual({ key: "X-Robots-Tag", value: "noindex, nofollow" });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("lets crawlers index the public demo deployment only", async () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(await nextConfig.headers?.()).toEqual([]);
  });
});
