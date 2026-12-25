import { CreateReviewInput, type ChangedFile, type ReviewResult } from "@prc/shared";
import { convertUnsafe } from "cmark-gfm-js";
import { describe, expect, it } from "vitest";
import { buildReviewPayload, runMarker } from "./payload";

const HEAD = "a".repeat(40);
const RUN = "11111111-1111-4111-8111-111111111111";
const patch = ["@@ -1,3 +1,4 @@", " a", "-b", "+b2", "+b3", " c"].join("\n");
const files: ChangedFile[] = [
  { filename: "a.ts", status: "modified", additions: 2, deletions: 1, changes: 3, patch },
];

const comment = (over: Record<string, unknown>) => ({
  path: "a.ts",
  line: 2,
  severity: "major" as const,
  category: "bug" as const,
  title: "Title",
  body: "Body",
  ...over,
});

function result(comments: ReturnType<typeof comment>[], summary = "Looks fine."): ReviewResult {
  return { summary, riskScore: 40, comments } as ReviewResult;
}

describe("buildReviewPayload", () => {
  it("builds one COMMENT review with only the selected, anchorable comments", () => {
    const r = result([comment({}), comment({ line: 2, endLine: 3 }), comment({ line: 99 })]);
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: r,
      selectedIdxs: [1, 2],
      files,
    });
    expect(built.input.event).toBe("COMMENT");
    expect(built.input.commitId).toBe(HEAD);
    expect(built.anchoredIdxs).toEqual([1]);
    expect(built.foldedIdxs).toEqual([2]);
    expect(built.input.comments).toHaveLength(1);
    expect(built.input.comments[0]).toMatchObject({
      path: "a.ts",
      line: 3,
      side: "RIGHT",
      startLine: 2,
      startSide: "RIGHT",
    });
    expect(built.input.body).toContain("could not be anchored");
    expect(built.input.body.endsWith(runMarker(RUN))).toBe(true);
    expect(CreateReviewInput.safeParse(built.input).success).toBe(true);
  });

  it("never posts unselected comments", () => {
    const r = result([comment({ title: "FIRST" }), comment({ title: "SECOND" })]);
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: r,
      selectedIdxs: [1],
      files,
    });
    const all = JSON.stringify(built.input);
    expect(all).toContain("SECOND");
    expect(all).not.toContain("FIRST");
  });

  it("ignores out-of-range and duplicate indexes", () => {
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: result([comment({})]),
      selectedIdxs: [0, 0, 7],
      files,
    });
    expect(built.input.comments).toHaveLength(1);
  });

  it("attaches a cleaned suggestion in a fence and drops redacted ones", () => {
    const r = result([
      comment({ suggestion: "const x = ``` ;" }),
      comment({ suggestion: "k = '[REDACTED]'" }),
    ]);
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: r,
      selectedIdxs: [0, 1],
      files,
    });
    expect(built.input.comments[0]?.body).toContain("````suggestion");
    expect(built.input.comments[1]?.body).not.toContain("suggestion");
  });

  it("neutralises mentions and HTML in summary, titles, bodies and folded notes", () => {
    const evil = "@octocat <img src=x> ![i](https://evil.test/a.png) https://evil.test";
    const r = result(
      [comment({ title: evil, body: evil }), comment({ line: 99, title: evil, path: "a.ts" })],
      evil,
    );
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: r,
      selectedIdxs: [0, 1],
      files,
    });
    const text = [built.input.body, ...built.input.comments.map((c) => c.body)].join("\n");
    expect(text).not.toMatch(/(^|[^\w])@octocat/);
    expect(text).not.toContain("<img");
    expect(text).not.toContain("evil.test");
  });

  it("the marker survives truncation of a huge summary and cannot be forged by it", () => {
    const r = result([], `${"x".repeat(70_000)} <!-- prc-run:other -->`);
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: r,
      selectedIdxs: [],
      files,
    });
    expect(built.input.body.length).toBeLessThanOrEqual(65_536);
    expect(built.input.body.endsWith(runMarker(RUN))).toBe(true);
    expect(built.input.body.match(/prc-run:/g)).toHaveLength(1);
  });

  it("quotes code exactly in bodies, titles, the summary and folded paths", () => {
    const r = result(
      [
        comment({ title: "Wrong `Map<K, V>`", body: "Use `handlers[name](req)` and `@Get()`." }),
        comment({ line: 99, path: "app/@modal/[id]/page.tsx", title: "Bad `a<b>`" }),
      ],
      "Returns `Promise<User[]>`.",
    );
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: r,
      selectedIdxs: [0, 1],
      files,
    });
    expect(built.input.comments[0]?.body).toContain("Wrong `Map<K, V>`");
    expect(built.input.comments[0]?.body).toContain("Use `handlers[name](req)` and `@Get()`.");
    expect(built.input.body).toContain("Returns `Promise<User[]>`.");
    expect(built.input.body).toContain("- `app/@modal/[id]/page.tsx:99` MAJOR: Bad `a<b>`");
  });

  it("cutting an oversized comment never turns code into a live mention", () => {
    for (let pad = 0; pad < 12; pad++) {
      const body = `${"<".repeat(1990)}${" ".repeat(pad)}\`${"@octocat ".repeat(200)}\``;
      const built = buildReviewPayload({
        runId: RUN,
        headSha: HEAD,
        result: result([comment({ body })]),
        selectedIdxs: [0],
        files,
      });
      const posted = built.input.comments[0]?.body ?? "";
      expect(posted.length).toBeLessThanOrEqual(8000);
      expect(posted).not.toMatch(/(^|[^A-Za-z0-9])@octocat/);
    }
  });

  it.each(["~~~", "``````"])("a suggestion cannot break out of an open %s fence", (fence) => {
    const evil = `a\n${fence}\n@octocat [x](https://evil.test)`;
    const built = buildReviewPayload({
      runId: RUN,
      headSha: HEAD,
      result: result([comment({ body: `Look:\n\n${fence}\ncode`, suggestion: evil })]),
      selectedIdxs: [0],
      files,
    });
    const html = convertUnsafe(built.input.comments[0]?.body ?? "");
    expect(html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, "")).not.toMatch(/@octocat|evil/);
  });
});
