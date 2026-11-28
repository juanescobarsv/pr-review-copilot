/**
 * Compiles the dataset cases flagged `sample` into `src/server/samples/samples.json` so the web
 * bundle never reads repo-root files at runtime (ADR-021). Run with `pnpm --filter @prc/web
 * samples:build`; a test fails when the committed JSON is stale.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { CaseId } from "@prc/shared";
import { loadCaseFile, loadFixtureDir } from "@prc/mcp-server/github/fs";

export const DATASET_DIR = resolve(__dirname, "../../../evals/dataset/v1");
export const SAMPLES_JSON = resolve(__dirname, "../src/server/samples/samples.json");

const DatasetIndex = z.object({ cases: z.array(CaseId) });

/** Fixture trees are `Map`s; plain objects keep own `constructor`/`__proto__` keys through JSON. */
const toObject = (m: ReadonlyMap<string, unknown>) =>
  Object.fromEntries([...m.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** Builds the samples JSON text in memory (stable ordering, trailing newline). */
export async function buildSamplesJson(datasetDir: string = DATASET_DIR): Promise<string> {
  const index = DatasetIndex.parse(
    JSON.parse(await readFile(join(datasetDir, "dataset.json"), "utf8")),
  );
  const samples = [];
  for (const id of index.cases) {
    const meta = await loadCaseFile(datasetDir, id);
    if (!meta.flags.sample) continue;
    const f = await loadFixtureDir(datasetDir, id);
    samples.push({
      id,
      fixture: {
        ...f,
        base: toObject(f.base),
        head: toObject(f.head),
        pathAuthors: toObject(f.pathAuthors),
      },
    });
  }
  return `${JSON.stringify({ version: 1, samples }, null, 1)}\n`;
}

if (process.argv[1]?.endsWith("build-samples.ts")) {
  void buildSamplesJson()
    .then((json) => writeFile(SAMPLES_JSON, json))
    .then(() => console.log(`wrote ${SAMPLES_JSON}`));
}
