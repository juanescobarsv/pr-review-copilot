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
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules.flatMap((r) => r.headers).map((h) => h.key)).not.toContain("X-Robots-Tag");
  });

  it.each(["", "1"])("sends the security headers for every path (PUBLIC_DEMO=%j)", async (demo) => {
    vi.stubEnv("PUBLIC_DEMO", demo);
    const [rule] = (await nextConfig.headers?.()) ?? [];
    expect(rule?.source).toBe("/:path*");
    const sent = Object.fromEntries((rule?.headers ?? []).map((h) => [h.key, h.value]));
    expect(sent["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(sent).toMatchObject({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
