import { describe, expect, it } from "vitest";
import { Recording } from "./recording.js";
import { sampleEvents, sampleRecording } from "./testing/fixtures.js";

const meta = sampleRecording().meta;

describe("Recording", () => {
  it("parses a valid synthetic recording", () => {
    const r = sampleRecording();
    expect(r.meta.capturedFrom).toBe("synthetic");
    expect(r.events).toHaveLength(sampleEvents.length);
  });

  it("accepts a live capture with a timestamp", () => {
    const r = Recording.safeParse({
      meta: { ...meta, capturedFrom: "live", capturedAt: "2026-11-27T10:00:00Z" },
      events: sampleEvents,
    });
    expect(r.success).toBe(true);
  });

  it("rejects an unknown capturedFrom", () => {
    expect(
      Recording.safeParse({ meta: { ...meta, capturedFrom: "seed" }, events: sampleEvents })
        .success,
    ).toBe(false);
  });

  it("rejects pipeline events", () => {
    const events = [
      {
        type: "pr.loaded",
        t: 0,
        title: "x",
        headSha: "0123456789abcdef0123456789abcdef01234567",
        fileCount: 1,
        additions: 1,
        deletions: 0,
      },
      ...sampleEvents,
    ];
    expect(Recording.safeParse({ meta, events }).success).toBe(false);
  });

  it("requires exactly one trailing run.finished", () => {
    expect(Recording.safeParse({ meta, events: sampleEvents.slice(0, -1) }).success).toBe(false);
    const last = sampleEvents.at(-1);
    expect(Recording.safeParse({ meta, events: [...sampleEvents, last] }).success).toBe(false);
    expect(Recording.safeParse({ meta, events: [] }).success).toBe(false);
  });

  it("rejects decreasing t", () => {
    const events = sampleEvents.map((e, i) => (i === 2 ? { ...e, t: 50 } : e));
    expect(Recording.safeParse({ meta, events }).success).toBe(false);
  });

  it("rejects unsafe sample ids", () => {
    for (const sampleId of ["../../x", "a/b", "<img src=x>", "UPPER"]) {
      expect(
        Recording.safeParse({ meta: { ...meta, sampleId }, events: sampleEvents }).success,
      ).toBe(false);
    }
  });

  it("allows at most one result and requires one for a succeeded run", () => {
    const result = sampleEvents.find((e) => e.type === "result");
    const twice = sampleEvents.flatMap((e) => (e === result ? [e, e] : [e]));
    expect(Recording.safeParse({ meta, events: twice }).success).toBe(false);
    const none = sampleEvents.filter((e) => e.type !== "result");
    expect(Recording.safeParse({ meta, events: none }).success).toBe(false);
  });

  it("requires paired tool events with unique seq", () => {
    const noFinish = sampleEvents.filter((e) => e.type !== "tool.finished");
    expect(Recording.safeParse({ meta, events: noFinish }).success).toBe(false);
    const noStart = sampleEvents.filter((e) => e.type !== "tool.started");
    expect(Recording.safeParse({ meta, events: noStart }).success).toBe(false);
    const start = sampleEvents.find((e) => e.type === "tool.started");
    const dup = sampleEvents.flatMap((e) => (e === start ? [e, e] : [e]));
    expect(Recording.safeParse({ meta, events: dup }).success).toBe(false);
  });

  it("rejects decreasing cumulative usage", () => {
    const events = sampleEvents.map((e) =>
      e.type === "run.finished" ? { ...e, usage: { ...e.usage, inputTokens: 1 } } : e,
    );
    expect(Recording.safeParse({ meta, events }).success).toBe(false);
  });
});
