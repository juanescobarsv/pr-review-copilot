import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseMessage, verifySignature } from "../src/inbound/webhook.js";

const secret = "test-secret-not-real-0123456789";
const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
const timestamp = String(nowMs / 1000);
const body = JSON.stringify({
  messageId: "<abc@mail.example.test>",
  ticketId: "3f2b8a52-6f0a-4d50-9d65-1c6a0f5d7a10",
  from: "pat@example.test",
  text: "Thanks, that fixed it.",
});

function sign(ts: string, raw: string): string {
  return createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
}

describe("verifySignature", () => {
  it("accepts a correct signature", () => {
    expect(() => verifySignature(secret, timestamp, sign(timestamp, body), body, nowMs)).not.toThrow();
  });

  it("rejects a tampered body", () => {
    const sig = sign(timestamp, body);
    expect(() => verifySignature(secret, timestamp, sig, body + " ", nowMs)).toThrow(/signature/);
  });

  it("rejects a signature of the wrong length or encoding", () => {
    expect(() => verifySignature(secret, timestamp, "abcd", body, nowMs)).toThrow(/signature/);
    expect(() => verifySignature(secret, timestamp, "zz", body, nowMs)).toThrow(/signature/);
  });

  it("rejects a stale timestamp even with a valid signature", () => {
    const old = String(nowMs / 1000 - 3600);
    expect(() => verifySignature(secret, old, sign(old, body), body, nowMs)).toThrow(/timestamp/);
  });
});

describe("parseMessage", () => {
  it("parses a valid payload", () => {
    expect(parseMessage(body)).toMatchObject({ from: "pat@example.test" });
  });

  it("rejects invalid JSON and bad ticket ids", () => {
    expect(() => parseMessage("{")).toThrow(/JSON/);
    expect(() => parseMessage(JSON.stringify({ ...JSON.parse(body), ticketId: "1" }))).toThrow();
  });
});
