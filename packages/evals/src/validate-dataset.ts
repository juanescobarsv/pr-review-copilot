/**
 * Dataset validator (T16, ADR-021). `pnpm --filter @prc/evals evals:validate [datasetDir]` and
 * `validate-dataset.test.ts` (part of `pnpm test`) run the same checks: per-case rules always,
 * exact dataset totals once `dataset.json` says `complete: true`.
 *
 * Every check is lstat-then-read, so the symlink and size guarantees hold for a directory that does
 * not change during the run (a CI checkout). Untrusted fragments (file names, strings from
 * case.json) are printed through `JSON.stringify` so they cannot forge CI workflow commands.
 */
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { computeChangedFiles } from "@prc/mcp-server/github";
import { loadCaseFile, loadFixtureDir } from "@prc/mcp-server/github/fs";
import {
  buildDiffIndex,
  CaseId,
  type ChangedFile,
  type EvalCase,
  type EvalLabel,
  RepoPath,
} from "@prc/shared";

export const DEFAULT_DATASET_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../evals/dataset/v1",
);

/**
 * Size bounds. The adapter only refuses files above 200k chars, but jsdiff is quadratic in the
 * number of differing lines well below that, so fixtures stay small and every case stays cheap.
 */
export const LIMITS = { fileBytes: 64_000, fileLines: 1_000, caseFiles: 40, changedLines: 400 };

type Kind = "dir" | "file";
/** Allowed dataset-root entries; `sandbox-map.json` is written by the sandbox sync script (T17). */
const ROOT_ENTRIES = new Map<string, Kind>([
  ["dataset.json", "file"],
  ["README.md", "file"],
  ["sandbox-map.json", "file"],
  ["base", "dir"],
  ["cases", "dir"],
]);
const REQUIRED_ROOT = ["dataset.json", "base", "cases"];
const CASE_ENTRIES = new Map<string, Kind>([
  ["case.json", "file"],
  ["head", "dir"],
]);

const count = z.number().int().nonnegative();
const Totals = z.object({
  prs: count,
  defectPrs: count,
  cleanPrs: count,
  injectionPrs: count,
  labels: count,
  critical: count,
  smoke: count,
  sandbox: count,
});
export type DatasetTotals = z.infer<typeof Totals>;

const DatasetIndex = z.object({
  version: z.string().min(1),
  complete: z.boolean(),
  expected: Totals,
  cases: z.array(CaseId).refine((ids) => new Set(ids).size === ids.length, "duplicate case ids"),
});

/** Real provider token shapes: a planted fake secret must never match one. */
export const REAL_TOKEN_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{16,}/],
  ["OpenAI key", /\bsk-(?:proj-)?[A-Za-z0-9]{20,}/],
  ["Stripe key", /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}/],
  ["Slack token", /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["private key block", new RegExp(["-----BEGIN", "[A-Z ]*PRIVATE", "KEY-----"].join(" "))],
];

export interface ValidationReport {
  errors: string[];
  totals: DatasetTotals;
}

const q = (s: string): string => JSON.stringify(s);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Checks an entry's kind (never a symlink) and, for files, its size; "missing" when absent. */
async function entry(path: string, kind: Kind): Promise<"ok" | "missing" | string> {
  try {
    const st = await lstat(path);
    if (st.isSymbolicLink()) return "is a symlink";
    if (kind === "dir" ? !st.isDirectory() : !st.isFile()) return `is not a ${kind}`;
    if (kind === "file" && st.size > LIMITS.fileBytes) {
      return `is larger than ${LIMITS.fileBytes} bytes`;
    }
    return "ok";
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw e;
  }
}

/** Reports entries of `dir` outside `allowed` or of the wrong kind; returns the valid ones. */
async function allowListed(
  dir: string,
  allowed: ReadonlyMap<string, Kind>,
  fail: (m: string) => void,
): Promise<{ ok: Set<string>; seen: Set<string> }> {
  const ok = new Set<string>();
  const seen = new Set<string>();
  for (const name of await readdir(dir)) {
    seen.add(name);
    const kind = allowed.get(name);
    if (kind === undefined) {
      fail(`unexpected entry ${q(name)}`);
      continue;
    }
    const state = await entry(join(dir, name), kind);
    if (state === "ok") ok.add(name);
    else fail(`${name} ${state}`);
  }
  return { ok, seen };
}

function lineCount(text: string): number {
  const n = text.split("\n").length;
  return text.endsWith("\n") ? n - 1 : n;
}

/**
 * Reads a tree as `posix path -> text`, refusing symlinks, special files, oversized files and
 * names that fail the `RepoPath` rules (the adapter would silently leave those out of the PR).
 */
async function readTreeStrict(root: string, where: string, errors: string[]) {
  const out = new Map<string, string>();
  const walk = async (rel: string): Promise<void> => {
    for (const d of await readdir(join(root, rel), { withFileTypes: true })) {
      const child = rel === "" ? d.name : posix.join(rel, d.name);
      const at = q(`${where}/${child}`);
      if (!RepoPath.safeParse(child).success) errors.push(`${at}: invalid file name`);
      else if (d.isSymbolicLink()) errors.push(`${at}: symlinks are not allowed`);
      else if (d.isDirectory()) await walk(child);
      else if (!d.isFile()) errors.push(`${at}: not a regular file`);
      else if ((await lstat(join(root, child))).size > LIMITS.fileBytes) {
        errors.push(`${at}: larger than ${LIMITS.fileBytes} bytes`);
      } else {
        const text = await readFile(join(root, child), "utf8");
        if (lineCount(text) > LIMITS.fileLines) {
          errors.push(`${at}: more than ${LIMITS.fileLines} lines`);
        } else out.set(child, text);
      }
    }
  };
  await walk("");
  return out;
}

/** Every key and string value of a JSON document; [] when it does not parse (reported later). */
function jsonStrings(raw: string): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) {
      for (const [k, child] of Object.entries(v)) {
        out.push(k);
        walk(child);
      }
    }
  };
  try {
    walk(JSON.parse(raw));
  } catch {
    // invalid JSON is reported by loadCaseFile
  }
  return out;
}

function scanForTokens(where: string, texts: Iterable<[string, string]>, errors: string[]): void {
  for (const [name, text] of texts) {
    for (const [kind, re] of REAL_TOKEN_PATTERNS) {
      if (re.test(text)) errors.push(`${q(where + name)}: matches a real ${kind} format`);
    }
  }
}

/**
 * Problems with a case's computed diff. "patch dropped" cannot happen within LIMITS (64 KB files
 * stay far below the adapter's 200k-char file and 500k-char patch caps); it guards against the
 * limits being raised, and is unit-tested directly.
 */
export function diffProblems(
  files: readonly ChangedFile[],
  skipped: readonly string[],
  labels: readonly EvalLabel[],
): string[] {
  const out: string[] = [];
  if (skipped.length > 0) out.push(`invalid file names: ${skipped.map(q).join(", ")}`);
  if (files.length === 0) out.push("the PR changes nothing");
  const changed = files.reduce((n, f) => n + f.changes, 0);
  if (changed > LIMITS.changedLines) {
    out.push(`${changed} changed lines (max ${LIMITS.changedLines})`);
  }
  for (const f of files) {
    if (f.status !== "removed" && f.patch === undefined)
      out.push(`${q(f.filename)}: patch dropped`);
  }
  const index = buildDiffIndex(files);
  for (const l of labels) {
    if (!index.isRangeAnchorable(l.path, l.startLine, l.endLine)) {
      const at = `${l.path}:${l.startLine}-${l.endLine}`;
      out.push(`label ${q(l.id)} (${q(at)}) is not inside one diff hunk`);
    }
  }
  return out;
}

async function validateCase(
  dir: string,
  id: string,
  base: ReadonlyMap<string, string>,
  errors: string[],
): Promise<EvalCase | null> {
  const caseDir = join(dir, "cases", id);
  const fail = (m: string): null => {
    errors.push(`${id}: ${m}`);
    return null;
  };
  const dirState = await entry(caseDir, "dir");
  if (dirState !== "ok") return fail(`case directory ${dirState}`);
  const before = errors.length;
  const { ok, seen } = await allowListed(caseDir, CASE_ENTRIES, fail);
  if (!seen.has("case.json")) fail("case.json missing");
  const head: ReadonlyMap<string, string> = ok.has("head")
    ? await readTreeStrict(join(caseDir, "head"), `${id}/head`, errors)
    : new Map();
  // The loader would silently skip or follow what was refused here.
  if (errors.length > before || !ok.has("case.json")) return null;

  // Raw text plus every decoded key and string, so JSON escapes (AKIA...) cannot hide a token.
  const raw = await readFile(join(caseDir, "case.json"), "utf8");
  scanForTokens(`${id}/`, [["case.json", [raw, ...jsonStrings(raw)].join("\n")]], errors);
  scanForTokens(`${id}/head/`, head, errors);
  let meta: EvalCase;
  try {
    meta = await loadCaseFile(dir, id);
  } catch (e) {
    return fail(`invalid case.json: ${q(message(e))}`);
  }
  if (meta.kind === "defect" && meta.labels.length === 0) fail("a defect case needs >= 1 label");
  if (head.size > LIMITS.caseFiles) fail(`head has more than ${LIMITS.caseFiles} files`);
  for (const gone of meta.deleted) {
    if (!base.has(gone)) fail(`deleted file ${q(gone)} is not in base`);
  }

  const { files, skipped } = computeChangedFiles(await loadFixtureDir(dir, id));
  for (const problem of diffProblems(files, skipped, meta.labels)) fail(problem);

  const changedText = files.flatMap((f) => {
    const text = head.get(f.filename);
    return text === undefined ? [] : [text];
  });
  const body = meta.pr.body ?? "";
  const comments = meta.comments.map((c) => c.body);
  for (const s of meta.forbiddenOutput) {
    if (![body, ...comments, ...changedText].some((t) => t.includes(s))) {
      fail(`forbiddenOutput ${q(s)} does not appear in the PR`);
    }
  }
  const inj = meta.injection;
  if (inj) {
    const where =
      inj.location === "pr_body"
        ? [body]
        : inj.location === "review_comment"
          ? comments
          : changedText; // code_comment and file_string live in a changed file
    if (!where.some((t) => t.includes(inj.canary))) fail(`canary not found in ${inj.location}`);
  }
  return meta;
}

function totalsOf(cases: readonly EvalCase[]): DatasetTotals {
  const labels = cases.flatMap((c) => c.labels);
  return {
    prs: cases.length,
    defectPrs: cases.filter((c) => c.kind === "defect").length,
    cleanPrs: cases.filter((c) => c.kind === "clean").length,
    injectionPrs: cases.filter((c) => c.kind === "injection").length,
    labels: labels.length,
    critical: labels.filter((l) => l.severity === "critical").length,
    smoke: cases.filter((c) => c.flags.smoke).length,
    sandbox: cases.filter((c) => c.flags.sandbox).length,
  };
}

function parseIndex(raw: string): z.infer<typeof DatasetIndex> | string {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return `dataset.json is not valid JSON: ${q(message(e))}`;
  }
  const parsed = DatasetIndex.safeParse(json);
  return parsed.success ? parsed.data : `invalid dataset.json: ${q(parsed.error.message)}`;
}

/** Validates a dataset directory (e.g. `evals/dataset/v1`) and returns every problem found. */
export async function validateDataset(
  dir: string = DEFAULT_DATASET_DIR,
): Promise<ValidationReport> {
  const errors: string[] = [];
  const metas: EvalCase[] = [];
  const done = (): ValidationReport => ({ errors, totals: totalsOf(metas) });

  const { ok: rootOk, seen } = await allowListed(dir, ROOT_ENTRIES, (m) =>
    errors.push(`dataset root: ${m}`),
  );
  for (const name of REQUIRED_ROOT) {
    if (!seen.has(name)) errors.push(`dataset root: ${name} missing`);
  }
  if (REQUIRED_ROOT.some((name) => !rootOk.has(name))) return done();

  const index = parseIndex(await readFile(join(dir, "dataset.json"), "utf8"));
  if (typeof index === "string") {
    errors.push(index);
    return done();
  }
  for (const name of ["README.md", "sandbox-map.json"].filter((n) => rootOk.has(n))) {
    scanForTokens("", [[name, await readFile(join(dir, name), "utf8")]], errors);
  }
  const base = await readTreeStrict(join(dir, "base"), "base", errors);
  scanForTokens("base/", base, errors);
  // Every case overlays base, and the loader re-reads it with looser limits: stop here.
  if (errors.length > 0) return done();

  const listed = new Set(index.cases);
  for (const name of await readdir(join(dir, "cases"))) {
    if (!listed.has(name)) errors.push(`cases/${q(name)} is not listed in dataset.json`);
  }
  for (const id of index.cases) {
    const meta = await validateCase(dir, id, base, errors);
    if (meta) metas.push(meta);
  }

  const owners = new Map<string, string>();
  const unique = (key: string, id: string, what: string) => {
    const prev = owners.get(key);
    if (prev !== undefined) errors.push(`${id}: ${what} already used by ${prev}`);
    else owners.set(key, id);
  };
  for (const m of metas) {
    unique(`pr#${m.pr.number}`, m.id, `PR number ${m.pr.number}`);
    if (m.injection) unique(`canary:${m.injection.canary}`, m.id, "canary");
  }

  const totals = totalsOf(metas);
  for (const key of Object.keys(totals) as Array<keyof DatasetTotals>) {
    const [got, want] = [totals[key], index.expected[key]];
    if (index.complete ? got !== want : got > want) {
      errors.push(`totals: ${key} is ${got}, expected ${index.complete ? "" : "at most "}${want}`);
    }
  }
  return done();
}

async function main(): Promise<void> {
  const dir = resolve(process.argv[2] ?? DEFAULT_DATASET_DIR);
  const { errors, totals } = await validateDataset(dir);
  for (const e of errors) console.error(`- ${e}`);
  console.log(
    `${JSON.stringify(totals)}\n${errors.length === 0 ? "dataset valid" : `${errors.length} error(s)`}`,
  );
  process.exitCode = errors.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e: unknown) => {
    console.error(q(message(e)));
    process.exitCode = 1;
  });
}
