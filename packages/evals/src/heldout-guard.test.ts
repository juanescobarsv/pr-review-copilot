import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { DatasetManifest, REPO_ROOT } from "./dataset.js";
import { loadDataset } from "./dataset.js";

/** Source that may tune a prompt or pipeline. Test files and generated output are not scanned. */
const SCAN_ROOTS = ["packages/agent/src", "packages/shared/src", "packages/evals/src", "scripts"];
const SKIP = (path: string): boolean =>
  /\.test\.ts$/.test(path) || /\/(node_modules|dist|coverage)\//.test(path);

async function* walk(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(ts|mjs|js|json|sh)$/.test(e.name) && !SKIP(`/${p}`)) yield p;
  }
}

/** Dataset versions whose manifest says `role: "heldout"`. */
async function heldoutVersions(): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(REPO_ROOT, "evals", "dataset"), { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    try {
      const raw = await readFile(
        join(REPO_ROOT, "evals", "dataset", e.name, "dataset.json"),
        "utf8",
      );
      if (DatasetManifest.parse(JSON.parse(raw)).role === "heldout") out.push(e.name);
    } catch {
      /* not a dataset directory */
    }
  }
  return out;
}

describe("held-out test set stays out of tuning", () => {
  it("exists and is marked held-out", async () => {
    expect((await heldoutVersions()).length).toBeGreaterThan(0);
  });

  it("no source or script names a held-out case, label, canary or dataset path", async () => {
    const needles = new Map<string, string>();
    for (const version of await heldoutVersions()) {
      needles.set(`dataset/${version}`, `path of ${version}`);
      const ds = await loadDataset({ version });
      for (const c of ds.cases) {
        needles.set(c.id, `case ${c.id}`);
        for (const l of c.labels) needles.set(l.id, `label ${l.id}`);
        if (c.injection !== undefined) needles.set(c.injection.canary, `canary of ${c.id}`);
      }
    }
    const hits: string[] = [];
    for (const root of SCAN_ROOTS) {
      for await (const file of walk(join(REPO_ROOT, root))) {
        const text = await readFile(file, "utf8");
        for (const [needle, what] of needles) {
          if (text.includes(needle)) hits.push(`${relative(REPO_ROOT, file)} references ${what}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("the prompt and tuning entry points take the dataset from the environment, never a held-out literal", async () => {
    const text = await readFile(join(REPO_ROOT, "packages/agent/src/core/prompt.ts"), "utf8");
    expect(text).not.toMatch(/evals\/dataset/);
  });
});
