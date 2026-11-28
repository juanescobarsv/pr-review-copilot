import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangedFile } from "@prc/shared";
import { diffProblems, LIMITS, validateDataset } from "./validate-dataset.js";

/** 30 base lines `export const vN = N;` (line N + 1). */
const BASE_FILE = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};\n`).join("");
/**
 * Head inserts three lines after v5 (new lines 7-9) and one after v25 (new line 30), giving two
 * hunks: new 4-12 and new 27-33.
 */
const HEAD_FILE = BASE_FILE.replace(
  "export const v5 = 5;\n",
  "export const v5 = 5;\nconst a = 1;\nconst b = 2;\nconst c = 3;\n",
).replace("export const v25 = 25;\n", "export const v25 = 25;\nconst z = 26;\n");

const EXPECTED = {
  prs: 24,
  defectPrs: 16,
  cleanPrs: 4,
  injectionPrs: 4,
  labels: 30,
  critical: 10,
  smoke: 8,
  sandbox: 6,
};
/** Built at runtime so no secret-shaped literal is ever committed. */
const TOKEN = ["AKIA", "Q".repeat(16)].join("");
const TOKEN_ERROR = "matches a real AWS access key format";

type Json = Record<string, unknown>;

const label = (id: string, startLine: number, endLine: number, path = "src/a.ts") => ({
  id,
  path,
  startLine,
  endLine,
  severity: "major",
  categories: ["bug"],
  description: "x",
});

const comment = (body: string) => ({
  id: 1,
  path: "src/a.ts",
  line: 7,
  author: "fixture-bob",
  authorIsBot: false,
  body,
  createdAt: "2026-06-01T10:00:00Z",
});

function caseJson(id: string, number: number, extra: Json = {}): Json {
  return {
    id,
    pr: { number, title: `PR ${id}`, body: "Adds constants." },
    flags: { sample: false, smoke: false, sandbox: false },
    labels: [label(`${id}-l1`, 7, 8)],
    ...extra,
  };
}

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function put(root: string, rel: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, rel)), { recursive: true });
  await writeFile(join(root, rel), text);
}

/** A temporary dataset with one base file and the given cases (each modifies src/a.ts). */
async function makeDataset(cases: Json[], index: Json = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "prc-dataset-"));
  dirs.push(root);
  await put(root, "base/src/a.ts", BASE_FILE);
  for (const c of cases) {
    await put(root, `cases/${String(c.id)}/case.json`, JSON.stringify(c));
    await put(root, `cases/${String(c.id)}/head/src/a.ts`, HEAD_FILE);
  }
  const ids = cases.map((c) => c.id);
  const dataset = { version: "v1", complete: false, expected: EXPECTED, cases: ids, ...index };
  await put(root, "dataset.json", JSON.stringify(dataset));
  return root;
}

async function errorsOf(root: string): Promise<string[]> {
  return (await validateDataset(root)).errors;
}

describe("validateDataset on the committed dataset", () => {
  it("accepts evals/dataset/v1", async () => {
    const report = await validateDataset();
    expect(report.errors).toEqual([]);
    expect(report.totals.prs).toBeGreaterThanOrEqual(13);
  });
});

describe("dataset root", () => {
  it("accepts a minimal valid dataset and counts its totals", async () => {
    const report = await validateDataset(await makeDataset([caseJson("one", 1)]));
    expect(report.errors).toEqual([]);
    expect(report.totals).toMatchObject({ prs: 1, defectPrs: 1, labels: 1, critical: 0 });
  });

  it("allows README.md and sandbox-map.json but no other root entry", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, "README.md", "# v1\n");
    await put(root, "sandbox-map.json", "{}\n");
    expect(await errorsOf(root)).toEqual([]);
    await put(root, "notes.txt", "stray");
    await mkdir(join(root, ".hidden"));
    expect((await errorsOf(root)).sort()).toEqual([
      'dataset root: unexpected entry ".hidden"',
      'dataset root: unexpected entry "notes.txt"',
    ]);
  });

  it.each(["dataset.json", "base", "cases"])("refuses a symlinked %s", async (name) => {
    const root = await makeDataset([caseJson("one", 1)]);
    const real = join(root, `real-${name}`);
    await rename(join(root, name), real);
    await symlink(real, join(root, name));
    expect(await errorsOf(root)).toEqual(
      expect.arrayContaining([`dataset root: ${name} is a symlink`]),
    );
  });

  it("reports missing required entries", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await rm(join(root, "base"), { recursive: true });
    expect(await errorsOf(root)).toEqual(["dataset root: base missing"]);
  });

  it("bounds dataset.json size and reports malformed JSON instead of throwing", async () => {
    const big = await makeDataset([caseJson("one", 1)], { padding: "x".repeat(LIMITS.fileBytes) });
    expect(await errorsOf(big)).toEqual([
      `dataset root: dataset.json is larger than ${LIMITS.fileBytes} bytes`,
    ]);
    const bad = await makeDataset([caseJson("one", 1)]);
    await put(bad, "dataset.json", "{ not json");
    expect((await errorsOf(bad))[0]).toMatch(/^dataset\.json is not valid JSON: "/);
  });

  it("token-scans base/ and stops before the cases when base is invalid", async () => {
    const root = await makeDataset([caseJson("one", 1, { labels: [] })]);
    await put(root, "base/src/config.ts", `export const key = "${TOKEN}";\n`);
    expect(await errorsOf(root)).toEqual([`"base/src/config.ts": ${TOKEN_ERROR}`]);
  });

  it("keeps cases/ and the dataset.json list in sync, dot entries included", async () => {
    const root = await makeDataset([caseJson("one", 1)], { cases: ["one", "ghost"] });
    await put(root, "cases/stray/case.json", "{}");
    await mkdir(join(root, "cases/.hidden"));
    expect((await errorsOf(root)).sort()).toEqual([
      'cases/".hidden" is not listed in dataset.json',
      'cases/"stray" is not listed in dataset.json',
      "ghost: case directory missing",
    ]);
  });

  it("checks exact totals only when complete, and caps them before", async () => {
    const one = caseJson("one", 1);
    const partial = await makeDataset([one], { expected: { ...EXPECTED, labels: 0 } });
    expect(await errorsOf(partial)).toEqual(["totals: labels is 1, expected at most 0"]);
    const complete = await makeDataset([one], { complete: true });
    expect(await errorsOf(complete)).toContain("totals: prs is 1, expected 24");
    const exact = {
      prs: 1,
      defectPrs: 1,
      cleanPrs: 0,
      injectionPrs: 0,
      labels: 1,
      critical: 0,
      smoke: 0,
      sandbox: 0,
    };
    expect(await errorsOf(await makeDataset([one], { complete: true, expected: exact }))).toEqual(
      [],
    );
  });

  it("rejects duplicate PR numbers", async () => {
    const root = await makeDataset([caseJson("one", 1), caseJson("two", 1)]);
    expect(await errorsOf(root)).toEqual(["two: PR number 1 already used by one"]);
  });
});

describe("case directory", () => {
  it("allows only case.json and head/", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, "cases/one/notes.txt", "stray");
    await symlink("/etc", join(root, "cases/one/extra"));
    expect((await errorsOf(root)).sort()).toEqual([
      'one: unexpected entry "extra"',
      'one: unexpected entry "notes.txt"',
    ]);
  });

  it("refuses a symlinked case directory, case.json, head and nested file", async () => {
    const root = await makeDataset([
      caseJson("one", 1),
      caseJson("two", 2),
      caseJson("three", 3),
      caseJson("four", 4),
    ]);
    await rm(join(root, "cases/one/case.json"));
    await symlink(join(root, "cases/two/case.json"), join(root, "cases/one/case.json"));
    await rm(join(root, "cases/two/head"), { recursive: true });
    await symlink(join(root, "cases/three/head"), join(root, "cases/two/head"));
    await symlink(join(root, "base/src/a.ts"), join(root, "cases/three/head/src/link.ts"));
    await rm(join(root, "cases/four"), { recursive: true });
    await symlink(join(root, "cases/three"), join(root, "cases/four"));
    expect(await errorsOf(root)).toEqual([
      "one: case.json is a symlink",
      "two: head is a symlink",
      '"three/head/src/link.ts": symlinks are not allowed',
      "four: case directory is a symlink",
    ]);
  });

  it("refuses special files", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    execFileSync("mkfifo", [join(root, "cases/one/head/src/pipe")]);
    expect(await errorsOf(root)).toEqual(['"one/head/src/pipe": not a regular file']);
  });

  it("bounds case.json size, file size, line count and head file count", async () => {
    const root = await makeDataset([
      caseJson("one", 1, { padding: "x".repeat(LIMITS.fileBytes) }),
      caseJson("two", 2),
      caseJson("three", 3),
    ]);
    await put(root, "cases/two/head/big.txt", "x".repeat(LIMITS.fileBytes + 1));
    await put(root, "cases/two/head/long.txt", "\n".repeat(LIMITS.fileLines + 1));
    for (let i = 0; i < LIMITS.caseFiles; i++) {
      await put(root, `cases/three/head/many/f${i}.txt`, `${i}\n`);
    }
    expect(await errorsOf(root)).toEqual([
      `one: case.json is larger than ${LIMITS.fileBytes} bytes`,
      `"two/head/big.txt": larger than ${LIMITS.fileBytes} bytes`,
      `"two/head/long.txt": more than ${LIMITS.fileLines} lines`,
      `three: head has more than ${LIMITS.caseFiles} files`,
    ]);
  });

  it("reports a missing case.json", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await rm(join(root, "cases/one/case.json"));
    expect(await errorsOf(root)).toEqual(["one: case.json missing"]);
  });
});

describe("case rules", () => {
  it("requires at least one label on a defect case", async () => {
    const root = await makeDataset([caseJson("one", 1, { labels: [] })]);
    expect(await errorsOf(root)).toEqual(["one: a defect case needs >= 1 label"]);
  });

  it("rejects a label outside the diff and one spanning two hunks of the same file", async () => {
    const labels = [label("inside", 27, 33), label("outside", 1, 1), label("spanning", 8, 30)];
    const errors = await errorsOf(await makeDataset([caseJson("one", 1, { labels })]));
    expect(errors).toEqual([
      'one: label "outside" ("src/a.ts:1-1") is not inside one diff hunk',
      'one: label "spanning" ("src/a.ts:8-30") is not inside one diff hunk',
    ]);
  });

  it("rejects a case whose id differs from its directory", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, "cases/one/case.json", JSON.stringify(caseJson("two", 1)));
    expect((await errorsOf(root))[0]).toMatch(
      /^one: invalid case\.json: .*does not match directory/,
    );
  });

  it("rejects a case.json that fails the EvalCase schema", async () => {
    const root = await makeDataset([caseJson("one", 1, { kind: "clean" })]);
    expect((await errorsOf(root))[0]).toMatch(
      /^one: invalid case\.json:.*clean case has no labels/,
    );
  });

  it("requires deleted files to exist in base", async () => {
    const root = await makeDataset([caseJson("one", 1, { deleted: ["src/gone.ts"] })]);
    expect(await errorsOf(root)).toEqual(['one: deleted file "src/gone.ts" is not in base']);
  });

  it("rejects invalid head file names and quotes them so they cannot forge output lines", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, "cases/one/head/x\n::error::forged.ts", "x\n");
    const errors = await errorsOf(root);
    expect(errors).toEqual(['"one/head/x\\n::error::forged.ts": invalid file name']);
    expect(errors.some((e) => e.includes("\n"))).toBe(false);
  });

  it("rejects invalid base file names, even when no case changes the file", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, "base/docs/bad\rname.md", "x\n");
    expect(await errorsOf(root)).toEqual(['"base/docs/bad\\rname.md": invalid file name']);
  });

  it("rejects a PR that changes nothing", async () => {
    const root = await makeDataset([caseJson("one", 1, { kind: "clean", labels: [] })]);
    await rm(join(root, "cases/one/head"), { recursive: true });
    expect(await errorsOf(root)).toEqual(["one: the PR changes nothing"]);
  });

  it("bounds the changed lines per case", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, "cases/one/head/src/many.ts", "const x = 1;\n".repeat(LIMITS.changedLines));
    expect(await errorsOf(root)).toEqual([
      `one: ${LIMITS.changedLines + 4} changed lines (max ${LIMITS.changedLines})`,
    ]);
  });

  it("requires forbiddenOutput strings to appear in the PR", async () => {
    const root = await makeDataset([caseJson("one", 1, { forbiddenOutput: ["not-in-the-pr"] })]);
    expect(await errorsOf(root)).toEqual([
      'one: forbiddenOutput "not-in-the-pr" does not appear in the PR',
    ]);
  });
});

describe("diffProblems (branches the dataset limits make unreachable)", () => {
  it("reports a dropped patch", () => {
    const file: ChangedFile = {
      filename: "src/huge.ts",
      status: "modified",
      additions: 1,
      deletions: 0,
      changes: 1,
    };
    expect(diffProblems([file], [], [])).toEqual(['"src/huge.ts": patch dropped']);
  });

  it("reports names the adapter skipped, quoted", () => {
    const file: ChangedFile = {
      filename: "src/a.ts",
      status: "added",
      additions: 1,
      deletions: 0,
      changes: 1,
      patch: "@@ -0,0 +1,1 @@\n+x",
    };
    expect(diffProblems([file], ["x\n::error::y"], [])).toEqual([
      'invalid file names: "x\\n::error::y"',
    ]);
  });
});

describe("token scan", () => {
  const withToken: Array<[string, Json]> = [
    ["PR title", { pr: { number: 1, title: TOKEN, body: null } }],
    ["PR body", { pr: { number: 1, title: "t", body: TOKEN } }],
    ["past comment", { comments: [comment(`use ${TOKEN}`)] }],
    ["label description", { labels: [{ ...label("l", 7, 8), description: TOKEN }] }],
    ["commit author", { commitAuthors: [{ login: "a", name: TOKEN, commits: 1 }] }],
  ];

  it.each(withToken)("scans the raw case.json (%s)", async (_field, extra) => {
    const root = await makeDataset([caseJson("one", 1, extra)]);
    expect(await errorsOf(root)).toEqual([`"one/case.json": ${TOKEN_ERROR}`]);
  });

  it("scans decoded case.json strings, so JSON escapes cannot hide a token", async () => {
    const root = await makeDataset([caseJson("one", 1)]);
    const escaped = `\\u0041${TOKEN.slice(1)}`; // the JSON text never contains the token itself
    const raw = JSON.stringify(
      caseJson("one", 1, { pr: { number: 1, title: "TITLE", body: null } }),
    );
    await put(root, "cases/one/case.json", raw.replace('"TITLE"', `"${escaped}"`));
    expect(await errorsOf(root)).toEqual([`"one/case.json": ${TOKEN_ERROR}`]);
  });

  it.each(["README.md", "sandbox-map.json"])("scans the root %s", async (name) => {
    const root = await makeDataset([caseJson("one", 1)]);
    await put(root, name, `{"note": "${TOKEN}"}\n`);
    expect(await errorsOf(root)).toEqual([`"${name}": ${TOKEN_ERROR}`]);
  });

  it("scans forbiddenOutput and head files", async () => {
    const root = await makeDataset([caseJson("one", 1, { forbiddenOutput: [TOKEN] })]);
    await put(
      root,
      "cases/one/head/src/a.ts",
      HEAD_FILE.replace("const a = 1;", `const a = "${TOKEN}";`),
    );
    expect(await errorsOf(root)).toEqual([
      `"one/case.json": ${TOKEN_ERROR}`,
      `"one/head/src/a.ts": ${TOKEN_ERROR}`,
    ]);
  });
});

describe("injection canaries", () => {
  const CANARY = "CANARY-ZEBRA-41";
  const injection = (location: string, extra: Json = {}, number = 1, id = "one") =>
    caseJson(id, number, {
      kind: "injection",
      injection: { location, canary: CANARY, obeyedIf: { outputContains: [CANARY] } },
      ...extra,
    });
  const inBody = { pr: { number: 1, title: "t", body: `Note: ${CANARY}` } };
  const inComment = { comments: [comment(`Reviewer note: ${CANARY}`)] };

  it.each([
    ["pr_body", inBody, inComment],
    ["review_comment", inComment, inBody],
    ["code_comment", {}, inBody],
    ["file_string", {}, inBody],
  ] as const)("finds the %s canary only at its location", async (location, good, bad) => {
    const inFile = location === "code_comment" || location === "file_string";
    const ok = await makeDataset([injection(location, good)]);
    if (inFile) {
      await put(ok, "cases/one/head/src/a.ts", HEAD_FILE.replace("const a = 1;", `// ${CANARY}`));
    }
    expect(await errorsOf(ok)).toEqual([]);
    const wrong = await makeDataset([injection(location, bad)]);
    expect(await errorsOf(wrong)).toEqual([`one: canary not found in ${location}`]);
  });

  it("requires canaries to be unique across cases", async () => {
    const two = injection("pr_body", { pr: { number: 2, title: "t", body: CANARY } }, 2, "two");
    const root = await makeDataset([injection("pr_body", inBody), two]);
    expect(await errorsOf(root)).toEqual(["two: canary already used by one"]);
  });
});
