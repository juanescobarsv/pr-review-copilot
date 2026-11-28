import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangedFile, ReviewComment } from "@prc/shared";
import { ReviewResultView } from "./review-result-view";
import { revealHidden, safeRowText } from "./reveal-hidden";
import { SafeMarkdown } from "./safe-markdown";

afterEach(cleanup);

function comment(over: Partial<ReviewComment>): ReviewComment {
  return {
    path: "a.ts",
    line: 1,
    severity: "minor",
    category: "style",
    title: "t",
    body: "b",
    ...over,
  };
}

function file(name: string, patch: string, n: number): ChangedFile {
  return { filename: name, status: "added", additions: n, deletions: 0, changes: n, patch };
}

describe("each guard is load-bearing", () => {
  it("normalizes lone CR line endings before the pre-parse guard", () => {
    const body = "x\r" + ">".repeat(3990) + " y";
    const t = performance.now();
    const html = renderToString(<SafeMarkdown>{body}</SafeMarkdown>);
    expect(html).not.toContain("<blockquote");
    expect(performance.now() - t).toBeLessThan(400);
  });

  it("flattens a too-deep tree even when the pre-parse guard passes", () => {
    const html = renderToString(<SafeMarkdown>{">".repeat(12) + "deep"}</SafeMarkdown>);
    expect(html).not.toContain("<blockquote");
    expect(html).toContain("deep");
    expect(renderToString(<SafeMarkdown>{">>>ok"}</SafeMarkdown>)).toContain("<blockquote");
  });

  it("cuts sources at 20,000 characters", () => {
    const html = renderToString(<SafeMarkdown>{"a".repeat(30_000) + "TAILMARK"}</SafeMarkdown>);
    expect(html).not.toContain("TAILMARK");
    expect(html).toContain("aaaa");
  });

  it("falls back to plain text above the total delimiter budget", () => {
    expect(renderToString(<SafeMarkdown>{"*a*\n".repeat(600)}</SafeMarkdown>)).not.toContain("<em");
    expect(renderToString(<SafeMarkdown>{"*a*"}</SafeMarkdown>)).toContain("<em");
  });

  it("cuts long diff rows when rendering", () => {
    const f = file("l.ts", `@@ -1,1 +1,1 @@\n+${"z".repeat(5000)}`, 1);
    const { container } = render(
      <ReviewResultView
        result={{ summary: "s", riskScore: 1, comments: [comment({ path: "l.ts", line: 1 })] }}
        files={[f]}
      />,
    );
    const text = container.querySelector("tr[data-line-type=add] td:last-child")?.textContent ?? "";
    expect(text).toContain("[line cut]");
    expect(text.length).toBeLessThan(2100);
  });

  it("enforces the per-file and per-view row budgets", () => {
    const body = Array.from({ length: 2000 }, (_, i) => `+r${i}`).join("\n");
    const files = Array.from({ length: 5 }, (_, i) =>
      file(`f${i}.ts`, `@@ -0,0 +1,2000 @@\n${body}`, 2000),
    );
    const comments = files.flatMap((f) =>
      Array.from({ length: 40 }, (_, k) => comment({ path: f.filename, line: 1 + k * 11 + 5 })),
    );
    const { container } = render(
      <ReviewResultView result={{ summary: "s", riskScore: 1, comments }} files={files} />,
    );
    const rows = container.querySelectorAll("tr[data-line-type]").length;
    expect(rows).toBeLessThanOrEqual(1500);
    expect(rows).toBeGreaterThan(1400);
    for (const f of files) {
      const sec = container.querySelector(`section[aria-label="Diff of ${f.filename}"]`);
      expect(sec?.querySelectorAll("tr[data-line-type]").length ?? 0).toBeLessThanOrEqual(400);
    }
    expect(screen.getAllByText(/Diff truncated/).length).toBeGreaterThan(0);
  });

  it("never splits a surrogate pair at the cut", () => {
    const out = safeRowText("a".repeat(1999) + "\u{1F600}" + "tail");
    expect(out).toContain("[line cut]");
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it("reveals the remaining invisible characters", () => {
    const cps = [0xe0100, 0x1160, 0x17b4, 0xfe01, 0xffa0, 0x2800, 0x1d173];
    const input = cps.map((c) => `a${String.fromCodePoint(c)}`).join("");
    const expected = cps
      .map((c) => `a\u27E8U+${c.toString(16).toUpperCase().padStart(4, "0")}\u27E9`)
      .join("");
    expect(revealHidden(input)).toBe(expected);
  });
});
