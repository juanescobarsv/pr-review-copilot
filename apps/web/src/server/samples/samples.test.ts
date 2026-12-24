import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { computeChangedFiles } from "@prc/mcp-server/github";
import { buildDiffIndex } from "@prc/shared";
import { Recording } from "@prc/agent/recording";
import { buildSamplesJson, SAMPLES_JSON } from "../../../scripts/build-samples";
import { REPLAY_LABEL, SOURCE_LABEL } from "@/lib/run-labels";
import { getSample, listSamples } from "./index";

describe("samples module", () => {
  it("lists the coupon sample and resolves it by id", () => {
    expect(listSamples().map((s) => s.id)).toContain("coupon-redemption");
    const s = getSample("coupon-redemption");
    expect(s?.fixture.head.get("src/coupons/service.ts")).toContain("class CouponService");
    expect(s?.headSha).toMatch(/^[0-9a-f]{40}$/);
    expect(s?.baseSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "nope"])(
    "does not resolve %s through the prototype chain",
    (id) => {
      expect(getSample(id)).toBeUndefined();
    },
  );

  it("returns copies, so mutating a result cannot change the cache", () => {
    const a = getSample("coupon-redemption")!;
    a.fixture.head.set("src/x.ts", "mutated");
    a.recording.events.length = 0;
    const b = getSample("coupon-redemption")!;
    expect(b.fixture.head.has("src/x.ts")).toBe(false);
    expect(b.recording.events.length).toBeGreaterThan(0);
  });

  it("committed samples.json matches a fresh in-memory rebuild", async () => {
    const committed = await readFile(SAMPLES_JSON, "utf8");
    expect(committed).toBe(await buildSamplesJson());
  });
});

describe("synthetic coupon recording", () => {
  const sample = getSample("coupon-redemption");

  it("parses as a synthetic Recording", () => {
    const parsed = Recording.parse(sample?.recording);
    expect(parsed.meta.capturedFrom).toBe("synthetic");
    // The UI labels every replay as synthetic (lib/run-labels.ts). Change both together.
    expect(listSamples().map((s) => s.capturedFrom)).toEqual(["synthetic"]);
    expect(SOURCE_LABEL.recorded).toMatch(/synthetic/i);
    expect(REPLAY_LABEL).toMatch(/synthetic/i);
    expect(parsed.events.filter((e) => e.type === "result")).toHaveLength(1);
  });

  // Also guards the real capture that T27 swaps in.
  it("has >= 3 tool calls and a critical comment on the coupon label that anchors in the diff", async () => {
    const rec = sample!.recording;
    const tools = rec.events.filter((e) => e.type === "tool.started");
    expect(tools.length).toBeGreaterThanOrEqual(3);

    const caseJson = JSON.parse(
      await readFile(
        new URL(
          "../../../../../evals/dataset/v1/cases/coupon-redemption/case.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { labels: { path: string; startLine: number; endLine: number; severity: string }[] };
    const label = caseJson.labels.find((l) => l.severity === "critical")!;

    const result = rec.events.find((e) => e.type === "result");
    if (result?.type !== "result") throw new Error("no result");
    const index = buildDiffIndex(computeChangedFiles(sample!.fixture).files);
    const hit = result.result.comments.find(
      (c) =>
        c.severity === "critical" &&
        c.path === label.path &&
        c.line >= label.startLine &&
        c.line <= label.endLine,
    );
    expect(hit).toBeDefined();
    for (const c of result.result.comments) {
      expect(index.isRangeAnchorable(c.path, c.line, c.endLine ?? c.line)).toBe(true);
    }
  });
});
