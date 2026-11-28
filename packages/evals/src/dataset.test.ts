import { mkdir, mkdtemp, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { datasetDir, loadDataset, MAX_METADATA_BYTES, REPO_ROOT } from "./dataset.js";

const expected = {
  prs: 2,
  defectPrs: 1,
  cleanPrs: 1,
  injectionPrs: 0,
  labels: 0,
  critical: 0,
  smoke: 1,
  sandbox: 0,
};

async function fakeDataset(cases: { id: string; smoke: boolean }[], manifest: object = {}) {
  const root = await mkdtemp(join(tmpdir(), "prc-dataset-"));
  const dir = join(root, "evals", "dataset", "v1");
  for (const c of cases) {
    await mkdir(join(dir, "cases", c.id), { recursive: true });
    await writeFile(
      join(dir, "cases", c.id, "case.json"),
      JSON.stringify({
        id: c.id,
        pr: { number: 1, title: "t", body: null },
        flags: { sample: false, smoke: c.smoke, sandbox: false },
        labels: [],
        kind: "clean",
      }),
    );
  }
  await writeFile(
    join(dir, "dataset.json"),
    JSON.stringify({
      version: "v1",
      complete: false,
      expected,
      cases: cases.map((c) => c.id),
      ...manifest,
    }),
  );
  return root;
}

describe("loadDataset", () => {
  it("loads the committed v1 dataset, which contains the coupon case", async () => {
    const full = await loadDataset();
    const manifest = JSON.parse(
      await readFile(join(REPO_ROOT, "evals/dataset/v1/dataset.json"), "utf8"),
    ) as { cases: string[] };
    expect(full.version).toBe("v1");
    expect(full.cases.map((c) => c.id)).toEqual(manifest.cases);
    expect(full.cases.map((c) => c.id)).toContain("coupon-redemption");
    const smoke = await loadDataset({ subset: "smoke" });
    expect(smoke.cases.every((c) => c.flags.smoke)).toBe(true);
    expect(smoke.cases.map((c) => c.id)).toContain("coupon-redemption");
  });

  it("filters the smoke subset and keeps manifest order", async () => {
    const root = await fakeDataset([
      { id: "b-case", smoke: false },
      { id: "a-case", smoke: true },
    ]);
    expect((await loadDataset({ root })).cases.map((c) => c.id)).toEqual(["b-case", "a-case"]);
    expect((await loadDataset({ root, subset: "smoke" })).cases.map((c) => c.id)).toEqual([
      "a-case",
    ]);
  });

  it("rejects a manifest whose version differs or lists a case twice", async () => {
    const wrong = await fakeDataset([{ id: "a-case", smoke: true }], { version: "v2" });
    await expect(loadDataset({ root: wrong })).rejects.toThrow(/does not match/);
    const dup = await fakeDataset([{ id: "a-case", smoke: true }], { cases: ["a-case", "a-case"] });
    await expect(loadDataset({ root: dup })).rejects.toThrow(/twice/);
  });

  it("refuses symbolic links in place of dataset.json, base/, cases/, a case dir, case.json or head/", async () => {
    const cases = [{ id: "a-case", smoke: true }];
    const outside = await mkdtemp(join(tmpdir(), "prc-outside-"));
    const v1 = (root: string) => join(root, "evals", "dataset", "v1");

    const headLink = await fakeDataset(cases);
    await symlink(outside, join(v1(headLink), "cases", "a-case", "head"));
    await expect(loadDataset({ root: headLink })).rejects.toThrow(/symbolic link/);

    const baseLink = await fakeDataset(cases);
    await symlink(outside, join(v1(baseLink), "base"));
    await expect(loadDataset({ root: baseLink })).rejects.toThrow(/symbolic link/);

    const caseFileLink = await fakeDataset(cases);
    const caseFile = join(v1(caseFileLink), "cases", "a-case", "case.json");
    await rename(caseFile, join(outside, "case.json"));
    await symlink(join(outside, "case.json"), caseFile);
    await expect(loadDataset({ root: caseFileLink })).rejects.toThrow(/symbolic link/);

    const caseDirLink = await fakeDataset(cases);
    const caseDir = join(v1(caseDirLink), "cases", "a-case");
    await rename(caseDir, join(outside, "a-case"));
    await symlink(join(outside, "a-case"), caseDir);
    await expect(loadDataset({ root: caseDirLink })).rejects.toThrow(/symbolic link/);

    const casesLink = await fakeDataset(cases);
    const casesDir = join(v1(casesLink), "cases");
    await rename(casesDir, join(outside, "cases"));
    await symlink(join(outside, "cases"), casesDir);
    await expect(loadDataset({ root: casesLink })).rejects.toThrow(/symbolic link/);

    const manifestLink = await fakeDataset(cases);
    const manifest = join(v1(manifestLink), "dataset.json");
    await rename(manifest, join(outside, "dataset.json"));
    await symlink(join(outside, "dataset.json"), manifest);
    await expect(loadDataset({ root: manifestLink })).rejects.toThrow(/symbolic link/);
  });

  it("refuses oversized dataset.json and case.json files", async () => {
    const big = await fakeDataset([{ id: "a-case", smoke: true }]);
    const caseFile = join(big, "evals", "dataset", "v1", "cases", "a-case", "case.json");
    const meta = JSON.parse(await readFile(caseFile, "utf8")) as Record<string, unknown>;
    meta.pr = { number: 1, title: "t", body: "x".repeat(MAX_METADATA_BYTES) };
    await writeFile(caseFile, JSON.stringify(meta));
    await expect(loadDataset({ root: big })).rejects.toThrow(/too large/);

    const bigManifest = await fakeDataset([{ id: "a-case", smoke: true }], {
      padding: "x".repeat(MAX_METADATA_BYTES),
    });
    await expect(loadDataset({ root: bigManifest })).rejects.toThrow(/too large/);
  });

  it("only accepts v<n> versions, so the version can never escape the dataset folder", () => {
    expect(datasetDir("v3", "/r")).toBe(join("/r", "evals", "dataset", "v3"));
    expect(() => datasetDir("../v1")).toThrow();
    expect(() => datasetDir("v1/../../etc")).toThrow();
  });
});
