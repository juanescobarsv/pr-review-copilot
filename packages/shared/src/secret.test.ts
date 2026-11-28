import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { Secret } from "./secret.js";

describe("Secret", () => {
  const raw = "sk-ant-super-secret";
  const s = new Secret(raw);

  it("reveals its value only through reveal()", () => {
    expect(s.reveal()).toBe(raw);
  });

  it("never leaks through JSON, String or inspect", () => {
    expect(JSON.stringify({ key: s })).not.toContain(raw);
    expect(String(s)).not.toContain(raw);
    expect(`${s}`).not.toContain(raw);
    expect(inspect(s)).not.toContain(raw);
    expect(inspect({ nested: { s } }, { depth: 5 })).not.toContain(raw);
  });
});
