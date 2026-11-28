import { describe, expect, it } from "vitest";
import { isStatus, nextStatuses } from "../src/tracking/status.js";

describe("fulfilment status", () => {
  it("recognises valid statuses", () => {
    expect(isStatus("shipped")).toBe(true);
    expect(isStatus("lost")).toBe(false);
  });

  it("lists the single next status", () => {
    expect(nextStatuses("placed")).toEqual(["packed"]);
    expect(nextStatuses("returned")).toEqual([]);
  });
});
