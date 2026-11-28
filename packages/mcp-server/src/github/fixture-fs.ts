import { readdir, readFile, stat } from "node:fs/promises";
import { join, posix } from "node:path";
import { CaseId, EvalCase, GITHUB_LIMITS } from "@prc/shared";
import { PrFixture } from "./fixture.js";

/** Fixtures live in the sandbox repo under the owner's account (private). */
export const DEFAULT_FIXTURE_REPO = { owner: "juanescobarsv", repo: "prc-sandbox" } as const;

/** Largest fixture file read from disk; the adapter still truncates what it serves. */
const MAX_FILE_BYTES = GITHUB_LIMITS.fileContent * 5;

/** Reads a directory as a `relative/posix/path -> utf8 text` map; a missing root is empty. */
async function readTree(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (rel: string): Promise<void> => {
    let dirents;
    try {
      dirents = await readdir(join(root, rel), { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT" && rel === "") return;
      throw err;
    }
    for (const d of dirents) {
      const child = rel === "" ? d.name : posix.join(rel, d.name);
      if (d.isDirectory()) await walk(child);
      else if (d.isFile()) {
        if (out.size >= GITHUB_LIMITS.treeEntries)
          throw new Error("Fixture tree has too many files");
        if ((await stat(join(root, child))).size > MAX_FILE_BYTES) {
          throw new Error(`Fixture file too large: ${child}`);
        }
        out.set(child, await readFile(join(root, child), "utf8"));
      }
    }
  };
  await walk("");
  return out;
}

export async function loadCaseFile(datasetDir: string, caseId: string): Promise<EvalCase> {
  // Validate before any path join: the id must be a slug, never a path.
  const id = CaseId.parse(caseId);
  const raw = await readFile(join(datasetDir, "cases", id, "case.json"), "utf8");
  const meta = EvalCase.parse(JSON.parse(raw));
  if (meta.id !== id) throw new Error(`case.json id "${meta.id}" does not match directory "${id}"`);
  return meta;
}

/**
 * Builds a fixture from `base/` plus `cases/<id>/head/` (overlaid on base, minus `deleted`) and
 * `case.json`. `datasetDir` is the dataset root, e.g. `evals/dataset/v1`.
 */
export async function loadFixtureDir(
  datasetDir: string,
  caseId: string,
  repo: { owner: string; repo: string } = DEFAULT_FIXTURE_REPO,
): Promise<PrFixture> {
  const meta = await loadCaseFile(datasetDir, caseId);
  const base = await readTree(join(datasetDir, "base"));
  const overlay = await readTree(join(datasetDir, "cases", meta.id, "head"));
  const head = new Map([...base, ...overlay]);
  for (const gone of meta.deleted) head.delete(gone);
  return PrFixture.parse({
    ref: { ...repo, number: meta.pr.number },
    title: meta.pr.title,
    body: meta.pr.body,
    labels: meta.pr.labels,
    author: meta.pr.author,
    headRef: meta.pr.headRef,
    baseRef: meta.pr.baseRef,
    commits: meta.pr.commits,
    base,
    head,
    comments: meta.comments,
    commitAuthors: meta.commitAuthors,
    pathAuthors: meta.pathAuthors,
  });
}
