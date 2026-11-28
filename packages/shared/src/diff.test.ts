import { describe, expect, it } from "vitest";
import { buildDiffIndex, parsePatch } from "./diff.js";
import type { ChangedFile } from "./pr.js";

const multi = [
  "@@ -1,4 +1,5 @@",
  " a",
  "-b",
  "+b2",
  "+b3",
  " c",
  " d",
  "@@ -20,2 +21,2 @@ fn",
  " x",
  "-y",
  "+z",
].join("\n");

const file = (over: Partial<ChangedFile>): ChangedFile => ({
  filename: "a.ts",
  status: "modified",
  additions: 0,
  deletions: 0,
  changes: 0,
  ...over,
});

describe("parsePatch", () => {
  it("numbers old and new lines across multiple hunks", () => {
    const hunks = parsePatch(multi);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ oldStart: 1, oldLines: 4, newStart: 1, newLines: 5 });
    expect(hunks[0]?.lines.map((l) => [l.type, l.oldLine, l.newLine])).toEqual([
      ["context", 1, 1],
      ["del", 2, null],
      ["add", null, 2],
      ["add", null, 3],
      ["context", 3, 4],
      ["context", 4, 5],
    ]);
    expect(hunks[1]?.lines.map((l) => l.newLine)).toEqual([21, null, 22]);
  });

  it("handles a new file (all added)", () => {
    const [h] = parsePatch("@@ -0,0 +1,2 @@\n+one\n+two");
    expect(h?.lines.map((l) => l.newLine)).toEqual([1, 2]);
  });

  it("handles a deleted file (all deleted)", () => {
    const [h] = parsePatch("@@ -1,2 +0,0 @@\n-one\n-two\n");
    expect(h?.lines.every((l) => l.type === "del" && l.newLine === null)).toBe(true);
  });

  it("ignores the no-newline-at-EOF marker", () => {
    const [h] = parsePatch(
      "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file",
    );
    expect(h).toMatchObject({ oldLines: 1, newLines: 1 });
    expect(h?.lines.map((l) => l.type)).toEqual(["del", "add"]);
  });

  it("treats a blank line inside a hunk as context", () => {
    const [h] = parsePatch("@@ -1,3 +1,3 @@\n a\n\n c");
    expect(h?.lines.map((l) => l.newLine)).toEqual([1, 2, 3]);
  });

  it("ignores text before the first hunk and returns [] for empty input", () => {
    expect(parsePatch("")).toEqual([]);
    expect(parsePatch("junk\n+x")).toEqual([]);
  });
});

describe("buildDiffIndex", () => {
  const index = buildDiffIndex([
    file({ patch: multi }),
    file({
      filename: "new.ts",
      status: "renamed",
      previousFilename: "old.ts",
      patch: "@@ -1 +1 @@\n-a\n+b",
    }),
    file({ filename: "gone.ts", status: "removed", patch: "@@ -1 +0,0 @@\n-a" }),
    file({ filename: "bin.png", patch: undefined }),
  ]);

  it("accepts added and context lines on the new side", () => {
    for (const line of [1, 2, 3, 4, 5, 21, 22]) expect(index.isAnchorable("a.ts", line)).toBe(true);
  });

  it("rejects lines outside hunks and deleted-only positions", () => {
    expect(index.isAnchorable("a.ts", 6)).toBe(false);
    expect(index.isAnchorable("a.ts", 20)).toBe(false);
  });

  it("keys renamed files by their new name", () => {
    expect(index.isAnchorable("new.ts", 1)).toBe(true);
    expect(index.isAnchorable("old.ts", 1)).toBe(false);
  });

  it("rejects removed files, files without a patch and unknown paths", () => {
    expect(index.isAnchorable("gone.ts", 1)).toBe(false);
    expect(index.isAnchorable("bin.png", 1)).toBe(false);
    expect(index.isAnchorable("nope.ts", 1)).toBe(false);
  });
});

describe("isRangeAnchorable", () => {
  const index = buildDiffIndex([file({ patch: multi })]);

  it("accepts a range inside one hunk", () => {
    expect(index.isRangeAnchorable("a.ts", 2, 4)).toBe(true);
    expect(index.isRangeAnchorable("a.ts", 3, 3)).toBe(true);
  });

  it("rejects a range spanning two hunks even if both ends are anchorable", () => {
    expect(index.isAnchorable("a.ts", 5)).toBe(true);
    expect(index.isAnchorable("a.ts", 21)).toBe(true);
    expect(index.isRangeAnchorable("a.ts", 5, 21)).toBe(false);
  });

  it("rejects reversed, partial, fractional and unknown ranges", () => {
    expect(index.isRangeAnchorable("a.ts", 4, 2)).toBe(false);
    expect(index.isRangeAnchorable("a.ts", 4, 6)).toBe(false);
    expect(index.isRangeAnchorable("a.ts", 1.5, 2)).toBe(false);
    expect(index.isRangeAnchorable("nope.ts", 1, 2)).toBe(false);
  });
});

describe("hostile input", () => {
  it("does not treat diff-looking content as headers or markers", () => {
    const hunks = parsePatch(
      "@@ -1,2 +1,2 @@\n+@@ -9,9 +9,9 @@\n+\\ No newline at end of file\n x",
    );
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.lines.map((l) => l.newLine)).toEqual([1, 2, 3]);
  });

  it("survives huge or malformed headers and CRLF", () => {
    expect(parsePatch("@@ -1 +99999999999999999999 @@\n+x")).toHaveLength(1);
    expect(parsePatch("@@ -a +b @@\n+x")).toEqual([]);
    expect(parsePatch("@@ -1 +1 @@\r\n+x\r\n")[0]?.lines).toHaveLength(1);
  });

  it("handles many hunks without error", () => {
    const patch = Array.from({ length: 2000 }, (_, i) => `@@ -${i + 1} +${i + 1} @@\n+x`).join(
      "\n",
    );
    expect(parsePatch(patch)).toHaveLength(2000);
  });

  it("ignores prototype-like paths and non-integer lines", () => {
    const index = buildDiffIndex([file({ patch: multi })]);
    expect(index.isAnchorable("__proto__", 1)).toBe(false);
    expect(index.isAnchorable("constructor", 1)).toBe(false);
    expect(index.isAnchorable("a.ts", Number.NaN)).toBe(false);
    expect(index.isAnchorable("a.ts", -1)).toBe(false);
  });
});
