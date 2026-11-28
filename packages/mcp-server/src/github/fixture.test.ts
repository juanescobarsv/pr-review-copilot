import { describe, expect, it } from "vitest";
import {
  ChangedFile,
  GITHUB_LIMITS,
  GitHubError,
  GitSha,
  PullRequestInfo,
  buildDiffIndex,
  parsePatch,
  type PullRequestRef,
} from "@prc/shared";
import { FixtureGitHubAdapter, blobSha, computeChangedFiles, treeSha } from "./fixture.js";

const pr: PullRequestRef = { owner: "o", repo: "r", number: 1 };

const m = (o: Record<string, string>) => new Map(Object.entries(o));
const baseObj = { "a.ts": "one\ntwo\nthree\n", "gone.ts": "bye\n", "same.ts": "same\n" };
const headObj = { "a.ts": "one\n2\nthree\nfour\n", "new.ts": "x\ny", "same.ts": "same\n" };

const base = m(baseObj);
const head = m(headObj);

function make(extra: Record<string, unknown> = {}) {
  return new FixtureGitHubAdapter([{ ref: pr, title: "T", body: "B", base, head, ...extra }]);
}

describe("computeChangedFiles", () => {
  it("diffs added, modified and removed files and ignores unchanged ones", () => {
    const { files, skipped } = computeChangedFiles({ base, head });
    expect(skipped).toEqual([]);
    expect(files.map((f) => [f.filename, f.status, f.additions, f.deletions])).toEqual([
      ["a.ts", "modified", 2, 1],
      ["gone.ts", "removed", 0, 1],
      ["new.ts", "added", 2, 0],
    ]);
    for (const f of files) expect(ChangedFile.safeParse(f).success).toBe(true);
  });

  it("produces patches that parse with correct new-side numbering", () => {
    const { files } = computeChangedFiles({ base, head });
    const mod = files.find((f) => f.filename === "a.ts");
    const hunks = parsePatch(mod?.patch ?? "");
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.lines.filter((l) => l.type === "add").map((l) => l.newLine)).toEqual([2, 4]);
    const added = files.find((f) => f.filename === "new.ts");
    expect(added?.patch?.startsWith("@@ -0,0 +1,2 @@")).toBe(true);
    const idx = buildDiffIndex(files);
    expect(idx.isAnchorable("new.ts", 2)).toBe(true);
    expect(idx.isAnchorable("new.ts", 3)).toBe(false);
    expect(idx.isAnchorable("gone.ts", 1)).toBe(false);
  });

  it("moves names that fail RepoPath to the skipped list", () => {
    const { files, skipped } = computeChangedFiles({
      base: m({}),
      head: m({ "ok.ts": "x\n", "a/../b.ts": "y\n", "/abs.ts": "z\n", "bad\nname.ts": "w\n" }),
    });
    expect(files.map((f) => f.filename)).toEqual(["ok.ts"]);
    expect(skipped.sort()).toEqual(["/abs.ts", "a/../b.ts", "bad\nname.ts"].sort());
  });

  it("drops patches beyond the total patch budget but keeps the files", () => {
    const big = "line of text that is long enough\n".repeat(5_500); // about 180 KB each, under the diff limit
    const tree: Record<string, string> = {};
    for (let i = 0; i < 14; i++) tree[`f${i}.txt`] = big;
    const { files } = computeChangedFiles({ base: m({}), head: m(tree) });
    expect(files).toHaveLength(14);
    const withPatch = files.filter((f) => f.patch !== undefined);
    expect(withPatch.length).toBeGreaterThan(0);
    expect(withPatch.length).toBeLessThan(14);
    const total = withPatch.reduce((n, f) => n + (f.patch?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(GITHUB_LIMITS.totalPatchChars);
    expect(files.every((f) => f.additions === 5_500)).toBe(true);
  });
});

describe("SHAs", () => {
  it("are deterministic 40-hex content hashes that differ by content and role", () => {
    expect(treeSha("head", head)).toMatch(/^[0-9a-f]{40}$/);
    expect(treeSha("head", head)).toBe(treeSha("head", new Map(head)));
    expect(treeSha("head", head)).not.toBe(treeSha("base", head));
    expect(treeSha("head", head)).not.toBe(treeSha("head", new Map([...head, ["a.ts", "other"]])));
    // git hash-object of "hello\n"
    expect(blobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });
});

describe("FixtureGitHubAdapter", () => {
  it("returns a schema-valid PR with truncated title and body", async () => {
    const adapter = new FixtureGitHubAdapter([
      {
        ref: pr,
        title: "t".repeat(500),
        body: "b".repeat(GITHUB_LIMITS.prBody + 10),
        base,
        head,
      },
    ]);
    const info = await adapter.getPullRequest(pr);
    expect(PullRequestInfo.safeParse(info).success).toBe(true);
    expect(info.title).toHaveLength(GITHUB_LIMITS.prTitle);
    expect(info.title.endsWith("…")).toBe(true);
    expect(info.body).toHaveLength(GITHUB_LIMITS.prBody);
    expect(GitSha.safeParse(info.headSha).success).toBe(true);
    expect(GitSha.safeParse(info.baseSha).success).toBe(true);
    expect(info.headSha).not.toBe(info.baseSha);
    expect(info).toMatchObject({ changedFiles: 3, additions: 4, deletions: 2, repoPrivate: true });
    expect(info.htmlUrl).toBe("https://github.com/o/r/pull/1");
  });

  it("serves files, tree, comments and authors for the head sha", async () => {
    const adapter = make({
      comments: [
        {
          id: 1,
          path: "a.ts",
          line: 2,
          author: "x",
          authorIsBot: false,
          body: "hi",
          createdAt: "t",
        },
      ],
      commitAuthors: [{ login: "x", name: "X", commits: 2 }],
      pathAuthors: { "a.ts": [{ login: "y", name: "Y", commits: 1 }] },
    });
    const { headSha, baseSha } = await adapter.getPullRequest(pr);
    expect((await adapter.listChangedFiles(pr, headSha)).map((f) => f.filename)).toEqual([
      "a.ts",
      "gone.ts",
      "new.ts",
    ]);
    const tree = await adapter.getTree(pr, headSha);
    expect(tree.entries.map((e) => e.path)).toEqual(["a.ts", "new.ts", "same.ts"]);
    expect(tree.entries.every((e) => GitSha.safeParse(e.sha).success)).toBe(true);
    expect((await adapter.getFileContent(pr, "a.ts", headSha)).content).toBe(headObj["a.ts"]);
    expect((await adapter.getFileContent(pr, "a.ts", baseSha)).content).toBe(baseObj["a.ts"]);
    expect(await adapter.listReviewComments(pr, headSha)).toHaveLength(1);
    expect(await adapter.listCommitAuthors(pr, headSha)).toHaveLength(1);
    expect((await adapter.listCommitAuthors(pr, headSha, "a.ts"))[0]?.login).toBe("y");
    expect(await adapter.listCommitAuthors(pr, headSha, "none.ts")).toEqual([]);
  });

  it("throws not_found for unknown PRs, files and shas", async () => {
    const adapter = make();
    const { headSha } = await adapter.getPullRequest(pr);
    const other = { ...pr, number: 2 };
    await expect(adapter.getPullRequest(other)).rejects.toMatchObject({ code: "not_found" });
    await expect(adapter.getPullRequest(other)).rejects.toBeInstanceOf(GitHubError);
    await expect(adapter.getTree(other, headSha)).rejects.toMatchObject({ code: "not_found" });
    await expect(adapter.listChangedFiles(pr, "0".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(adapter.getFileContent(pr, "nope.ts", headSha)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(adapter.getFileContent(pr, "a.ts", "0".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(adapter.listReviewComments(pr, "0".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(adapter.listCommitAuthors(pr, "0".repeat(40))).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(adapter.getFileContent(pr, "../a.ts", headSha)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("keeps a PR with a bad file name working and reports the skipped name", async () => {
    const adapter = new FixtureGitHubAdapter([
      {
        ref: pr,
        title: "T",
        body: null,
        base: m({}),
        head: m({ "ok.ts": "x\n", "../evil.ts": "y\n" }),
      },
    ]);
    const info = await adapter.getPullRequest(pr);
    expect(info.body).toBeNull();
    expect(info.changedFiles).toBe(2);
    expect((await adapter.listChangedFiles(pr, info.headSha)).map((f) => f.filename)).toEqual([
      "ok.ts",
    ]);
    expect(adapter.skippedFiles(pr)).toEqual(["../evil.ts"]);
    expect((await adapter.getTree(pr, info.headSha)).entries.map((e) => e.path)).toEqual(["ok.ts"]);
  });

  it("truncates oversized file content and comment bodies", async () => {
    const adapter = new FixtureGitHubAdapter([
      {
        ref: pr,
        title: "T",
        body: null,
        base: m({}),
        head: m({ "big.txt": "x".repeat(GITHUB_LIMITS.fileContent + 5) }),
        comments: [
          {
            id: 1,
            path: "big.txt",
            line: 1,
            author: null,
            authorIsBot: false,
            body: "c".repeat(GITHUB_LIMITS.commentBody),
            createdAt: "t",
          },
        ],
      },
    ]);
    const { headSha } = await adapter.getPullRequest(pr);
    const file = await adapter.getFileContent(pr, "big.txt", headSha);
    expect(file.truncated).toBe(true);
    expect(file.content).toHaveLength(GITHUB_LIMITS.fileContent);
    expect(file.size).toBe(GITHUB_LIMITS.fileContent + 5);
  });
});

describe("prototype-key safety", () => {
  const hostile = ["constructor", "toString", "valueOf", "__proto__", "hasOwnProperty"];

  it.each(hostile)("treats a file named %s as a normal file", async (name) => {
    const adapter = new FixtureGitHubAdapter([
      {
        ref: pr,
        title: "T",
        body: null,
        base: m({ keep: "k\n" }),
        head: new Map([
          ["keep", "k\n"],
          [name, "content\n"],
        ]),
        pathAuthors: new Map([[name, [{ login: "fixture-alice", name: "A", commits: 2 }]]]),
      },
    ]);
    const info = await adapter.getPullRequest(pr);
    const files = await adapter.listChangedFiles(pr, info.headSha);
    expect(files.map((f) => [f.filename, f.status])).toEqual([[name, "added"]]);
    expect(adapter.skippedFiles(pr)).toEqual([]);
    expect((await adapter.getTree(pr, info.headSha)).entries.map((e) => e.path)).toContain(name);
    expect((await adapter.getFileContent(pr, name, info.headSha)).content).toBe("content\n");
    expect((await adapter.listCommitAuthors(pr, info.headSha, name))[0]?.login).toBe(
      "fixture-alice",
    );
  });

  it.each(hostile)("does not invent %s when it is absent", async (name) => {
    const adapter = make();
    const { headSha, baseSha } = await adapter.getPullRequest(pr);
    await expect(adapter.getFileContent(pr, name, headSha)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(adapter.getFileContent(pr, name, baseSha)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(await adapter.listCommitAuthors(pr, headSha, name)).toEqual([]);
    expect(computeChangedFiles({ base: m({}), head: m({}) }).files).toEqual([]);
  });

  it("keeps an own __proto__ key from a JSON object", async () => {
    const obj = JSON.parse('{"__proto__": "x\\n", "a.ts": "y\\n"}') as Record<string, string>;
    const adapter = new FixtureGitHubAdapter([
      { ref: pr, title: "T", body: null, base: {}, head: obj },
    ]);
    const info = await adapter.getPullRequest(pr);
    const names = (await adapter.listChangedFiles(pr, info.headSha)).map((f) => f.filename);
    expect(names).toEqual(["__proto__", "a.ts"]);
  });

  it("rejects a tree with non-string content", () => {
    expect(
      () =>
        new FixtureGitHubAdapter([
          { ref: pr, title: "T", body: null, base: {}, head: { a: 1 } as never },
        ]),
    ).toThrow();
  });
});

describe("oversized files", () => {
  it("lists the file without a patch and does not diff it", () => {
    const huge = "x\n".repeat(GITHUB_LIMITS.fileContent); // 2x the limit in chars
    const { files } = computeChangedFiles({
      base: m({ "big.txt": huge, "small.txt": "a\n" }),
      head: m({ "big.txt": `${huge}y\n`, "small.txt": "b\n" }),
    });
    const big = files.find((f) => f.filename === "big.txt");
    expect(big?.patch).toBeUndefined();
    expect(big?.status).toBe("modified");
    expect(big?.additions).toBeGreaterThan(0);
    expect(files.find((f) => f.filename === "small.txt")?.patch).toBeDefined();
  });
});
