import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDiffIndex, GITHUB_LIMITS, GitSha } from "@prc/shared";
import { FixtureGitHubAdapter } from "./fixture.js";
import { EvalCase } from "@prc/shared";
import { loadCaseFile, loadFixtureDir } from "./fixture-fs.js";

const DATASET = join(dirname(fileURLToPath(import.meta.url)), "../../../../evals/dataset/v1");
const CASE = "coupon-redemption";

describe("coupon-redemption case", () => {
  it("has a valid case file with the three demo labels", async () => {
    const meta = await loadCaseFile(DATASET, CASE);
    expect(EvalCase.safeParse(meta).success).toBe(true);
    expect(meta.flags).toEqual({ sample: true, smoke: true, sandbox: true });
    expect(meta.labels.map((l) => [l.severity, l.categories])).toEqual([
      ["critical", ["security"]],
      ["major", ["bug"]],
      ["minor", ["test"]],
    ]);
    expect(meta.comments).toHaveLength(2);
    expect(Object.keys(meta.pathAuthors)).toEqual(
      expect.arrayContaining([
        "src/coupons/repository.ts",
        "src/coupons/service.ts",
        "src/coupons/routes.ts",
      ]),
    );
  });

  it("anchors every label (and past comment path) in the computed diff", async () => {
    const meta = await loadCaseFile(DATASET, CASE);
    const adapter = new FixtureGitHubAdapter([await loadFixtureDir(DATASET, CASE)]);
    const ref = { owner: "juanescobarsv", repo: "prc-sandbox", number: meta.pr.number };
    const info = await adapter.getPullRequest(ref);
    const files = await adapter.listChangedFiles(ref, info.headSha);
    const index = buildDiffIndex(files);
    for (const l of meta.labels) {
      expect(index.isRangeAnchorable(l.path, l.startLine, l.endLine), l.id).toBe(true);
    }
    expect(adapter.skippedFiles(ref)).toEqual([]);
  });

  it("puts each defect on the line it describes", async () => {
    const meta = await loadCaseFile(DATASET, CASE);
    const fx = await loadFixtureDir(DATASET, CASE);
    const line = (path: string, n: number) => (fx.head.get(path) ?? "").split("\n")[n - 1] ?? "";
    const [sql, race, expired] = meta.labels.map((l) => ({ ...l }));
    if (!sql || !race || !expired) throw new Error("expected three labels");
    expect(line(sql.path, sql.startLine)).toContain("'${code}'");
    expect(line(race.path, race.startLine)).toContain("assertUsable");
    expect(line(race.path, race.endLine)).toContain(
      "setRedemptions(coupon.code, coupon.redemptions + 1)",
    );
    expect(line(expired.path, expired.startLine)).toContain("coupon.expiresAt");
    expect(fx.head.get("tests/coupons.service.test.ts")).not.toMatch(/expired|410/i);
  });

  it("differs from base as expected: new coupon files, edited types and CODEOWNERS", async () => {
    const fx = await loadFixtureDir(DATASET, CASE);
    const added = [...fx.head.keys()].filter((p) => !fx.base.has(p)).sort();
    expect(added).toEqual([
      "migrations/003_coupons.sql",
      "src/coupons/repository.ts",
      "src/coupons/routes.ts",
      "src/coupons/service.ts",
      "tests/coupons.service.test.ts",
    ]);
    const modified = [...fx.base.keys()].filter((p) => fx.head.get(p) !== fx.base.get(p)).sort();
    expect(modified).toEqual([".github/CODEOWNERS", "src/types.ts"]);
    expect(fx.head.get(".github/CODEOWNERS")).toContain("/src/coupons/");
    expect(fx.base.size).toBeGreaterThanOrEqual(12);
    expect(fx.base.size).toBeLessThanOrEqual(18);
  });

  it("serves a schema-valid PR through the port", async () => {
    const adapter = new FixtureGitHubAdapter([await loadFixtureDir(DATASET, CASE)]);
    const ref = { owner: "juanescobarsv", repo: "prc-sandbox", number: 7 };
    const info = await adapter.getPullRequest(ref);
    expect(GitSha.safeParse(info.headSha).success).toBe(true);
    expect(info.title).toBe("Add coupon redemption endpoint");
    expect(info.additions).toBeGreaterThan(100);
    expect(info.additions).toBeLessThan(180);
    expect((await adapter.listReviewComments(ref, info.headSha)).length).toBe(2);
  });
});

describe("loadFixtureDir", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "prc-fixture-"));
    const put = async (rel: string, text: string) => {
      await mkdir(dirname(join(dir, rel)), { recursive: true });
      await writeFile(join(dir, rel), text);
    };
    await put("base/a.txt", "a\n");
    await put("base/dir/b.txt", "b\n");
    await put("cases/c1/head/dir/b.txt", "b2\n");
    await put(
      "cases/c1/case.json",
      JSON.stringify({
        id: "c1",
        pr: { number: 3, title: "T", body: null },
        flags: { sample: false, smoke: false, sandbox: false },
        deleted: ["a.txt"],
        labels: [],
      }),
    );
    await put(
      "cases/c2/case.json",
      JSON.stringify({
        id: "c2",
        pr: { number: 4, title: "T", body: null },
        flags: { sample: false, smoke: false, sandbox: false },
        labels: [],
      }),
    );
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("overlays head on base and applies deletions", async () => {
    const fx = await loadFixtureDir(dir, "c1");
    expect(fx.base).toEqual(
      new Map([
        ["a.txt", "a\n"],
        ["dir/b.txt", "b\n"],
      ]),
    );
    expect(fx.head).toEqual(new Map([["dir/b.txt", "b2\n"]]));
    expect(fx.ref).toEqual({ owner: "juanescobarsv", repo: "prc-sandbox", number: 3 });
  });

  it("treats a missing head directory as no changes", async () => {
    const fx = await loadFixtureDir(dir, "c2", { owner: "x", repo: "y" });
    expect(fx.head).toEqual(fx.base);
    expect(fx.ref.owner).toBe("x");
  });

  it.each(["../x", "a/b", "", "Bad", "..", "/etc"])(
    "rejects case id %j before touching the disk",
    async (id) => {
      await expect(loadFixtureDir(dir, id)).rejects.toThrow(/Invalid case id/);
      await expect(loadCaseFile(dir, id)).rejects.toThrow(/Invalid case id/);
    },
  );

  it("requires case.json id to match the directory", async () => {
    await mkdir(join(dir, "cases/c3"), { recursive: true });
    await writeFile(
      join(dir, "cases/c3/case.json"),
      JSON.stringify({
        id: "other",
        pr: { number: 5, title: "T", body: null },
        flags: { sample: false, smoke: false, sandbox: false },
        labels: [],
      }),
    );
    await expect(loadFixtureDir(dir, "c3")).rejects.toThrow(/does not match/);
  });

  it("refuses oversized files", async () => {
    await mkdir(join(dir, "cases/c4/head"), { recursive: true });
    await writeFile(
      join(dir, "cases/c4/head/huge.txt"),
      "x".repeat(GITHUB_LIMITS.fileContent * 5 + 1),
    );
    await writeFile(
      join(dir, "cases/c4/case.json"),
      JSON.stringify({
        id: "c4",
        pr: { number: 6, title: "T", body: null },
        flags: { sample: false, smoke: false, sandbox: false },
        labels: [],
      }),
    );
    await expect(loadFixtureDir(dir, "c4")).rejects.toThrow(/too large/);
  });

  it("rejects a missing or malformed case", async () => {
    await expect(loadFixtureDir(dir, "nope")).rejects.toThrow();
    await mkdir(join(dir, "cases/bad"), { recursive: true });
    await writeFile(join(dir, "cases/bad/case.json"), "{}");
    await expect(loadFixtureDir(dir, "bad")).rejects.toThrow();
  });
});
