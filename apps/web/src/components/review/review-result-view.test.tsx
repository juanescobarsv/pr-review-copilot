import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeChangedFiles } from "@prc/mcp-server/github";
import {
  buildDiffIndex,
  type ChangedFile,
  type ReviewComment,
  type ReviewResult,
} from "@prc/shared";
import { getSample } from "@/server/samples";
import { PostReviewPanel } from "../posting/post-review-panel";
import { ReviewResultView } from "./review-result-view";
import { MarkdownBoundary } from "./markdown-boundary";
import { MAX_ROWS_PER_FILE, planDiff } from "./diff-view";
import { SafeMarkdown, safeGithubHref } from "./safe-markdown";
import { revealHidden, safeRowText } from "./reveal-hidden";
import { renderToString } from "react-dom/server";

afterEach(cleanup);

function couponCase() {
  const sample = getSample("coupon-redemption");
  if (!sample) throw new Error("missing sample");
  const last = [...sample.recording.events].reverse().find((e) => e.type === "result");
  if (!last || last.type !== "result") throw new Error("missing result");
  const { files } = computeChangedFiles({ base: sample.fixture.base, head: sample.fixture.head });
  return { result: last.result as ReviewResult, files };
}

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

describe("ReviewResultView on the coupon sample", () => {
  const { result, files } = couponCase();

  it("renders the gauge, summary and the critical comment on its file and line", () => {
    render(<ReviewResultView result={result} files={files} />);
    const meter = screen.getByRole("meter", { name: "Risk score" });
    expect(meter).toHaveAttribute("aria-valuenow", "82");
    expect(meter).toHaveAttribute("aria-valuetext", expect.stringContaining("critical"));
    expect(screen.getByText(/Adds POST \/coupons\/redeem/)).toBeInTheDocument();

    const diff = screen.getByRole("region", { name: "Diff of src/coupons/repository.ts" });
    const card = within(diff).getByRole("article", {
      name: /critical security comment on src\/coupons\/repository\.ts:9/,
    });
    expect(within(card).getByText("Critical")).toBeInTheDocument();
    expect(within(card).getByText("security")).toBeInTheDocument();
    // The card sits directly under the row of new-side line 9.
    const row = card.closest("tr")?.previousElementSibling;
    expect(row?.children[1]).toHaveTextContent("9");
    expect(row).toHaveAttribute("data-line-type", "add");
  });

  it("groups comments by path without files", () => {
    render(<ReviewResultView result={result} />);
    expect(
      screen.getByRole("region", { name: "Comments on src/coupons/service.ts" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it("shows the partial notice with skipped files", () => {
    render(<ReviewResultView result={result} partial skippedFiles={["big.sql"]} />);
    expect(screen.getByRole("note")).toHaveTextContent("Partial review");
    expect(screen.getByText("big.sql")).toBeInTheDocument();
  });

  it("keeps comments reachable by keyboard and controlled checkboxes work", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ReviewResultView
        result={result}
        files={files}
        selection={{ selected: new Set([0]), onChange }}
      />,
    );
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(3);
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
    await user.tab();
    const seen: string[] = [];
    for (let i = 0; i < 20 && seen.length < 10; i++) {
      seen.push(document.activeElement?.getAttribute("aria-label") ?? "");
      await user.tab();
    }
    expect(seen.some((l) => l.startsWith("Post comment: SQL injection"))).toBe(true);
    expect(seen.some((l) => l.startsWith("critical security comment"))).toBe(true);
    const box = screen.getByRole("checkbox", { name: /Post comment: Redemption cap/ });
    box.focus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledWith(new Set([0, 1]));
    expect(boxes[2]).toHaveAccessibleName(/Expired-coupon/);
  });

  it("anchors off-diff comments in a fallback list", () => {
    render(
      <ReviewResultView
        result={{
          summary: "s",
          riskScore: 5,
          comments: [comment({ path: "src/coupons/repository.ts", line: 9999 })],
        }}
        files={files}
      />,
    );
    const list = screen.getByRole("group", { name: "Comments outside the visible diff" });
    expect(within(list).getByRole("article")).toBeInTheDocument();
  });

  it("renders suggestion blocks", () => {
    render(
      <ReviewResultView
        result={{ summary: "s", riskScore: 5, comments: [comment({ suggestion: "const x = 1;" })] }}
      />,
    );
    expect(screen.getByLabelText("Suggested change", { selector: "pre" })).toHaveTextContent(
      "const x = 1;",
    );
  });
});

describe("markdown sanitization", () => {
  it("never renders raw HTML, remote images or unsafe links", () => {
    const md = [
      "<script>alert(1)</script>",
      '<img src="https://evil.test/x.png" onerror="alert(1)">',
      "![pixel](https://evil.test/p.png)",
      "[bad](javascript:alert(1))",
      "[other](https://example.com/x)",
      "[ok](https://github.com/o/r/pull/1)",
    ].join("\n\n");
    const { container } = render(<SafeMarkdown>{md}</SafeMarkdown>);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["https://github.com/o/r/pull/1"]);
    expect(container.querySelector("a")).toHaveAttribute("rel", "noopener noreferrer");
    expect(container.innerHTML).not.toContain("javascript:");
  });

  it("only accepts http(s) GitHub URLs", () => {
    expect(safeGithubHref("javascript:alert(1)")).toBeNull();
    expect(safeGithubHref("data:text/html,x")).toBeNull();
    expect(safeGithubHref("https://github.com.evil.test/x")).toBeNull();
    expect(safeGithubHref("https://github.com/a/b")).toBe("https://github.com/a/b");
    for (const bad of [
      "http://github.com/a",
      "https://evilgithub.com/x",
      "https://codeload.github.com/o/r/zip/main",
      "javascript://github.com/%0Aalert(1)",
      "data://github.com/x",
      "https://evil.test@github.com/",
      "https://user:pw@github.com/x",
      "https://github.com:8443/x",
    ]) {
      expect(safeGithubHref(bad), bad).toBeNull();
    }
    expect(safeGithubHref("not a url")).toBeNull();
  });
});

describe("PostReviewPanel stub", () => {
  it("mounts with its final props and is disabled", () => {
    function Host() {
      const [selected, setSelected] = useState<ReadonlySet<number>>(new Set([0, 1]));
      return (
        <PostReviewPanel
          runId="r1"
          commentCount={3}
          selected={selected}
          onSelectionChange={setSelected}
          prUrl="https://github.com/o/r/pull/1"
          post={null}
          disabledReason="Posting is disabled: no GitHub token."
        />
      );
    }
    render(<Host />);
    expect(screen.getByText("2 of 3 comments selected.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post review" })).toBeDisabled();
  });
});

const TWO_HUNKS: ChangedFile = {
  filename: "src/a.ts",
  status: "modified",
  additions: 3,
  deletions: 1,
  changes: 4,
  patch: [
    "@@ -1,3 +1,3 @@",
    " one",
    "-old two",
    "+new two",
    " three",
    "@@ -40,3 +40,4 @@",
    " forty",
    "+forty-one",
    "+forty-two",
    " forty-three",
  ].join("\n"),
};

function planFor(cs: ReviewComment[]) {
  return planDiff(
    TWO_HUNKS,
    cs.map((comment, index) => ({ comment, index })),
    100,
  );
}

describe("diff anchoring", () => {
  it("anchors on the second hunk, on context lines and on added lines", () => {
    const plan = planFor([
      comment({ path: "src/a.ts", line: 41 }),
      comment({ path: "src/a.ts", line: 40 }),
      comment({ path: "src/a.ts", line: 1 }),
    ]);
    expect([...plan.inline.keys()].sort((a, b) => a - b)).toEqual([1, 40, 41]);
    expect(plan.offDiff).toEqual([]);
  });

  it("sends a deleted line's OLD number, a gap line and a cross-hunk range off-diff", () => {
    // old line 2 is the deleted row; new line 2 exists ("new two"); old 41 is not new-side.
    const cs = [
      comment({ path: "src/a.ts", line: 41, endLine: 100, title: "range-out" }),
      comment({ path: "src/a.ts", line: 20, title: "gap" }),
      comment({ path: "src/a.ts", line: 3, endLine: 41, title: "cross" }),
    ];
    const plan = planFor(cs);
    expect(plan.offDiff.map((c) => c.comment.title)).toEqual(["range-out", "gap", "cross"]);
    render(
      <ReviewResultView
        result={{ summary: "s", riskScore: 1, comments: cs }}
        files={[TWO_HUNKS]}
      />,
    );
    const list = screen.getByRole("group", { name: "Comments outside the visible diff" });
    expect(within(list).getAllByRole("article")).toHaveLength(3);
  });

  it("agrees with buildDiffIndex", () => {
    const idx = buildDiffIndex([TWO_HUNKS]);
    for (const [line, end] of [
      [1, 1],
      [2, 3],
      [3, 41],
      [40, 42],
      [41, 43],
      [39, 39],
      [44, 44],
      [41, 100],
    ] as const) {
      const plan = planFor([comment({ path: "src/a.ts", line, endLine: end })]);
      expect(plan.offDiff.length === 0, `${line}-${end}`).toBe(
        idx.isRangeAnchorable("src/a.ts", line, end),
      );
    }
  });

  it("places a range comment under its start line", () => {
    const plan = planFor([comment({ path: "src/a.ts", line: 40, endLine: 42 })]);
    expect([...plan.inline.keys()]).toEqual([40]);
  });

  it("caps a 500k-char patch and moves comments past the cap off-diff", () => {
    const lines = ["@@ -1,1 +1,200000 @@", ...Array.from({ length: 199_999 }, (_, i) => `+l${i}`)];
    const patch = lines.join("\n").slice(0, 500_000);
    const file: ChangedFile = {
      filename: "big.ts",
      status: "added",
      additions: 1,
      deletions: 0,
      changes: 1,
      patch,
    };
    const cs = [comment({ path: "big.ts", line: 3 }), comment({ path: "big.ts", line: 90_000 })];
    const t = Date.now();
    const plan = planDiff(
      file,
      cs.map((c, index) => ({ comment: c, index })),
      10_000,
    );
    expect(plan.rows).toBeLessThanOrEqual(MAX_ROWS_PER_FILE);
    expect(plan.inline.has(3)).toBe(true);
    expect(Date.now() - t).toBeLessThan(2000);
    const { container } = render(
      <ReviewResultView result={{ summary: "s", riskScore: 1, comments: cs }} files={[file]} />,
    );
    expect(container.querySelectorAll("tr").length).toBeLessThan(MAX_ROWS_PER_FILE * 2 + 50);
  });

  it("keeps the diff scroll region focusable", async () => {
    const user = userEvent.setup();
    render(
      <ReviewResultView
        result={{ summary: "s", riskScore: 1, comments: [comment({ path: "src/a.ts", line: 41 })] }}
        files={[TWO_HUNKS]}
      />,
    );
    const region = screen.getByRole("region", { name: /Scrollable diff for src\/a\.ts/ });
    await user.tab();
    expect(region).toHaveFocus();
  });
});

describe("hostile markdown depth", () => {
  const bodies = [">".repeat(3998) + " x", "- ".repeat(1990) + "x", "> - ".repeat(990) + "x"];
  it("renders deep sources as plain text without throwing, in bounded time", () => {
    for (const b of bodies) {
      const t = Date.now();
      const { container, unmount } = render(<SafeMarkdown>{b}</SafeMarkdown>);
      expect(container.querySelector("blockquote")).toBeNull();
      expect(Date.now() - t).toBeLessThan(1000);
      unmount();
    }
  });

  it("keeps sibling findings when one comment body is poisoned", () => {
    const cs = [
      comment({ title: "real critical", severity: "critical", body: "fine" }),
      comment({ title: "poison", body: bodies[0] ?? "x" }),
    ];
    render(<ReviewResultView result={{ summary: "s", riskScore: 1, comments: cs }} />);
    expect(screen.getByRole("article", { name: /real critical/ })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: /poison/ })).toBeInTheDocument();
  });

  it("allows ordinary nesting and no headings or tables", () => {
    const { container } = render(
      <SafeMarkdown>{"# H\n\n> q\n\n- a\n  - b\n\n| a |\n|---|\n| b |"}</SafeMarkdown>,
    );
    expect(container.querySelector("h1,table")).toBeNull();
    expect(container.querySelector("blockquote")).not.toBeNull();
    expect(container.querySelectorAll("li").length).toBe(2);
  });

  it("keeps ordinary fenced code with deep indentation as code", () => {
    const src = "```\n" + " ".repeat(24) + "indented\n```";
    const { container } = render(<SafeMarkdown>{src}</SafeMarkdown>);
    expect(container.querySelector("pre code")?.textContent).toContain("indented");
  });

  it("boundary shows the fallback when a child throws", () => {
    function Boom(): never {
      throw new Error("x");
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MarkdownBoundary fallback={<p>fallback</p>}>
        <Boom />
      </MarkdownBoundary>,
    );
    spy.mockRestore();
    expect(screen.getByText("fallback")).toBeInTheDocument();
  });
});

describe("hidden characters and unknown enums", () => {
  it("covers tag, invisible-operator and soft-hyphen characters", () => {
    for (const ch of ["\u00AD", "\u2061", "\u2064", "\u{E0041}", "\u{E007F}", "\u061C", "\u2060"]) {
      expect(revealHidden(`a${ch}b`), ch).toMatch(/^a\u27E8U\+[0-9A-F]{4,5}\u27E9b$/);
    }
    expect(revealHidden("plain text")).toBe("plain text");
  });

  it("separates non-adjacent hunks", () => {
    render(
      <ReviewResultView
        result={{
          summary: "s",
          riskScore: 1,
          comments: [
            comment({ path: "src/a.ts", line: 1 }),
            comment({ path: "src/a.ts", line: 41 }),
          ],
        }}
        files={[TWO_HUNKS]}
      />,
    );
    expect(screen.getByText(/next hunk/)).toBeInTheDocument();
  });

  it("makes bidi and zero-width characters visible", () => {
    expect(revealHidden("a\u202Eb\u200Bc")).toBe("a\u27E8U+202E\u27E9b\u27E8U+200B\u27E9c");
    const evil = "\u202Esrc";
    const { container } = render(
      <ReviewResultView
        result={{
          summary: `s${"\u2066"}`,
          riskScore: 1,
          comments: [
            comment({ path: evil, title: `t${evil}`, body: `b${evil}`, suggestion: `x${evil}` }),
          ],
        }}
        partial
        skippedFiles={[evil]}
      />,
    );
    expect(container.textContent).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200B-\u200F]/);
    expect(container.textContent).toContain("\u27E8U+202E\u27E9");
  });

  it("does not throw on unknown severity or category", () => {
    const bad = { ...comment({}), severity: "nope", category: "weird" } as unknown as ReviewComment;
    render(<ReviewResultView result={{ summary: "s", riskScore: 1, comments: [bad] }} />);
    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });

  it("uses unique ids for two gauges", () => {
    const { container } = render(
      <>
        <ReviewResultView result={{ summary: "s", riskScore: 1, comments: [] }} />
        <ReviewResultView result={{ summary: "s", riskScore: 2, comments: [] }} />
      </>,
    );
    const ids = [...container.querySelectorAll("[role=meter]")].map((m) =>
      m.getAttribute("aria-labelledby"),
    );
    expect(new Set(ids).size).toBe(2);
  });
});

describe("parsed-tree depth guard (fuzz)", () => {
  const probes = [
    "x\r" + ">".repeat(3990) + " y",
    "```" + " a`b\n" + ">".repeat(3980) + " x",
    "<div>\n```\n\n" + ">".repeat(3980) + " x",
    "*a ".repeat(1300),
    "*a **b ".repeat(500),
    "- ".repeat(1990) + "x",
    "> - ".repeat(990) + "x",
  ];
  const alphabet = [
    ">",
    "- ",
    "* ",
    "1. ",
    "`",
    "```",
    "~~~",
    "*",
    "**",
    "_",
    "<div>",
    "\r",
    "\n",
    " ",
    "  ",
    "\t",
    "[",
    "](",
    "x",
  ];
  function rng(seed: number) {
    let a = seed;
    return () => {
      a = (a * 1664525 + 1013904223) % 4294967296;
      return a / 4294967296;
    };
  }
  const fuzz: string[] = [];
  const rand = rng(42);
  for (let i = 0; i < 200; i++) {
    const heavy = alphabet[Math.floor(rand() * alphabet.length)] ?? "x";
    let out = "";
    while (out.length < 4000) {
      out += rand() < 0.7 ? heavy : (alphabet[Math.floor(rand() * alphabet.length)] ?? "x");
    }
    fuzz.push(out.slice(0, 4000));
  }

  it("never throws and stays fast for probes and 200 random bodies", () => {
    for (const body of [...probes, ...fuzz]) {
      const t = performance.now();
      expect(() => renderToString(<SafeMarkdown>{body}</SafeMarkdown>)).not.toThrow();
      expect(performance.now() - t, body.slice(0, 40)).toBeLessThan(1500);
    }
  }, 60_000);

  it("renders 50 worst-case comments in bounded total time", () => {
    const cs = Array.from({ length: 50 }, (_, i) =>
      comment({ title: `c${i}`, body: probes[i % probes.length] ?? "x" }),
    );
    const t = performance.now();
    expect(() =>
      renderToString(
        <ReviewResultView result={{ summary: probes[0] ?? "x", riskScore: 1, comments: cs }} />,
      ),
    ).not.toThrow();
    expect(performance.now() - t).toBeLessThan(10_000);
  }, 60_000);
});

describe("row text caps and mutants", () => {
  it("cuts long rows and bounds token expansion", () => {
    const long = safeRowText("a".repeat(5000));
    expect(long.length).toBeLessThan(2100);
    expect(long).toContain("[line cut]");
    const hidden = safeRowText("\u202E".repeat(3000));
    expect(hidden.length).toBeLessThan(2100);
    expect(safeRowText("short")).toBe("short");
  });

  it("reveals hidden characters in diff lines and path headings", () => {
    const patch = "@@ -1,1 +1,2 @@\n ctx\n+bad\u202Eline";
    const file: ChangedFile = {
      filename: "p\u202Eq.ts",
      status: "modified",
      additions: 1,
      deletions: 0,
      changes: 1,
      patch,
    };
    const { container } = render(
      <ReviewResultView
        result={{
          summary: "s",
          riskScore: 1,
          comments: [comment({ path: file.filename, line: 2 })],
        }}
        files={[file]}
      />,
    );
    expect(container.textContent).not.toMatch(/[\u202E]/);
    expect(screen.getByRole("heading", { name: /p\u27E8U\+202E\u27E9q\.ts/ })).toBeInTheDocument();
    expect(container.textContent).toContain("bad\u27E8U+202E\u27E9line");
  });

  it("covers the extended invisible set", () => {
    for (const ch of [
      "\u2028",
      "\u2029",
      "\u206A",
      "\u206F",
      "\u180E",
      "\u3164",
      "\u115F",
      "\u034F",
      "\uFE0F",
    ]) {
      expect(revealHidden(`a${ch}b`), ch).toMatch(/^a\u27E8U\+[0-9A-F]{4}\u27E9b$/);
    }
  });

  it("limits context rows, per-file rows and the per-view budget", () => {
    const body = Array.from({ length: 60 }, (_, i) => `+r${i}`).join("\n");
    const file: ChangedFile = {
      filename: "w.ts",
      status: "added",
      additions: 60,
      deletions: 0,
      changes: 60,
      patch: `@@ -0,0 +1,60 @@\n${body}`,
    };
    const plan = planDiff(file, [{ comment: comment({ path: "w.ts", line: 30 }), index: 0 }], 1000);
    expect(plan.rows).toBe(11);
    expect(plan.segments.filter((s) => s.kind === "gap")).toHaveLength(2);
    const capped = planDiff(file, [{ comment: comment({ path: "w.ts", line: 30 }), index: 0 }], 3);
    expect(capped.rows).toBe(3);
    expect(capped.truncated).toBe(true);
    expect(capped.offDiff).toHaveLength(1);
    const files = Array.from({ length: 6 }, (_, i) => ({ ...file, filename: `v${i}.ts` }));
    const cs = files.map((f) => comment({ path: f.filename, line: 1 }));
    const { container } = render(
      <ReviewResultView result={{ summary: "s", riskScore: 1, comments: cs }} files={files} />,
    );
    expect(container.querySelectorAll("tbody tr").length).toBeLessThan(6 * 30);
  });
});
