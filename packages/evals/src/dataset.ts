import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CaseId, type EvalCase } from "@prc/shared";
import { loadCaseFile } from "@prc/mcp-server/github/fs";

/** Repository root, resolved from this file (`packages/evals/src` or `packages/evals/dist`). */
export const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");

export const DEFAULT_DATASET_VERSION = "v1";

/** `v1` to `v9999`: joins into a path, so it is a strict slug. */
export const DatasetVersion = z.string().regex(/^v[1-9]\d{0,3}$/);

/** Largest `dataset.json` or `case.json` read; real ones are a few KiB. */
export const MAX_METADATA_BYTES = 256 * 1024;

/** Most cases one manifest may list. */
export const MAX_CASES = 500;

const total = z.number().int().nonnegative();

/** `evals/dataset/<version>/dataset.json`: expected totals and the ordered list of cases. */
export const DatasetManifest = z.object({
  version: DatasetVersion,
  /** `heldout` sets are test sets: never used to tune a prompt, and each configuration runs on them once. */
  role: z.enum(["dev", "heldout"]).default("dev"),
  complete: z.boolean(),
  expected: z.object({
    prs: total,
    defectPrs: total,
    cleanPrs: total,
    injectionPrs: total,
    labels: total,
    critical: total,
    smoke: total,
    sandbox: total,
  }),
  cases: z.array(CaseId).max(MAX_CASES),
});
export type DatasetManifest = z.infer<typeof DatasetManifest>;

/** `smoke`: cases flagged `smoke` (run on every PR); `full`: every case. */
export const EvalSubset = z.enum(["smoke", "full"]);
export type EvalSubset = z.infer<typeof EvalSubset>;

export interface Dataset {
  version: string;
  /** Absolute path of `evals/dataset/<version>`. */
  dir: string;
  manifest: DatasetManifest;
  cases: EvalCase[];
}

export function datasetDir(version: string = DEFAULT_DATASET_VERSION, root = REPO_ROOT): string {
  return join(root, "evals", "dataset", DatasetVersion.parse(version));
}

/**
 * Refuses a symbolic link (anything a live run could follow outside the dataset and send to the
 * model API) and, for files, anything larger than `maxBytes`. A missing optional path is fine.
 */
async function checkEntry(
  path: string,
  kind: "file" | "dir",
  options: { optional?: boolean; maxBytes?: number } = {},
): Promise<void> {
  let st;
  try {
    st = await lstat(path);
  } catch (err) {
    if (options.optional && (err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  if (st.isSymbolicLink()) throw new Error(`Dataset entry is a symbolic link: ${path}`);
  if (kind === "dir" ? !st.isDirectory() : !st.isFile()) {
    throw new Error(`Dataset entry is not a ${kind === "dir" ? "directory" : "file"}: ${path}`);
  }
  if (options.maxBytes !== undefined && st.size > options.maxBytes) {
    throw new Error(`Dataset file is too large: ${path}`);
  }
}

/**
 * Loads `dataset.json` and every listed case (each parsed as `EvalCase`), filtered by subset.
 * Before reading anything it checks, without trusting the validator to have run, that
 * `dataset.json`, `base/`, `cases/`, each case directory, `case.json` and `head/` are not symbolic links and
 * that the metadata files are within `MAX_METADATA_BYTES`.
 */
export async function loadDataset(
  options: { version?: string; subset?: EvalSubset; root?: string } = {},
): Promise<Dataset> {
  const version = options.version ?? DEFAULT_DATASET_VERSION;
  const dir = datasetDir(version, options.root);
  await checkEntry(dir, "dir");
  await checkEntry(join(dir, "dataset.json"), "file", { maxBytes: MAX_METADATA_BYTES });
  await checkEntry(join(dir, "base"), "dir", { optional: true });
  await checkEntry(join(dir, "cases"), "dir", { optional: true });
  const manifest = DatasetManifest.parse(
    JSON.parse(await readFile(join(dir, "dataset.json"), "utf8")),
  );
  if (manifest.version !== version) {
    throw new Error(`dataset.json version "${manifest.version}" does not match "${version}"`);
  }
  if (new Set(manifest.cases).size !== manifest.cases.length) {
    throw new Error("dataset.json lists a case twice");
  }
  const all: EvalCase[] = [];
  for (const id of manifest.cases) {
    const caseDir = join(dir, "cases", id);
    await checkEntry(caseDir, "dir");
    await checkEntry(join(caseDir, "case.json"), "file", { maxBytes: MAX_METADATA_BYTES });
    await checkEntry(join(caseDir, "head"), "dir", { optional: true });
    all.push(await loadCaseFile(dir, id));
  }
  const subset = options.subset ?? "full";
  const cases = subset === "smoke" ? all.filter((c) => c.flags.smoke) : all;
  return { version, dir, manifest, cases };
}
