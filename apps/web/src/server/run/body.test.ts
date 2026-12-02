import { describe, expect, it } from "vitest";
import { readCappedText } from "./body";

const post = (body: BodyInit | null) => new Request("http://x/", { method: "POST", body });

describe("readCappedText", () => {
  it("returns small bodies and the empty body", async () => {
    expect(await readCappedText(post("hello"), 10)).toBe("hello");
    expect(await readCappedText(post(null), 10)).toBe("");
  });

  it("returns null once a streamed body passes the cap, without reading the rest", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new TextEncoder().encode("x".repeat(100)));
      },
    });
    const req = new Request("http://x/", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(await readCappedText(req, 250)).toBeNull();
    expect(pulled).toBeLessThan(10);
  });
});
