import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db.js";
import { BreachWatcher } from "../src/sla/watcher.js";
import type { Ticket } from "../src/types.js";

const created = new Date("2026-05-01T09:00:00Z");

const ticket: Ticket = {
  id: "t-1",
  title: "VPN down",
  body: "Nobody can connect",
  status: "open",
  priority: "urgent",
  requesterId: "u-1",
  assigneeId: null,
  createdAt: created,
  updatedAt: created,
  resolvedAt: null,
};

const db: Db = {
  query: async () =>
    ({
      rows: [{ priority: "urgent", resolve_within_minutes: 240 }],
      rowCount: 1,
    }) as never,
  transaction: async (fn) => fn(db),
};

describe("BreachWatcher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fires at the SLA deadline", async () => {
    const onBreach = vi.fn();
    const now = created.getTime();
    const watcher = new BreachWatcher(db, onBreach, () => now);
    await watcher.watch(ticket);
    vi.advanceTimersByTime(239 * 60_000);
    expect(onBreach).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * 60_000);
    expect(onBreach).toHaveBeenCalledWith("t-1");
  });

  it("does not fire after unwatch", async () => {
    const onBreach = vi.fn();
    const watcher = new BreachWatcher(db, onBreach, () => created.getTime());
    await watcher.watch(ticket);
    watcher.unwatch("t-1");
    vi.advanceTimersByTime(10 * 60 * 60_000);
    expect(onBreach).not.toHaveBeenCalled();
  });
});
