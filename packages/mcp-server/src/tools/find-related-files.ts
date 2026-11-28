import { posix } from "node:path";
import { z } from "zod";
import { checkPaths } from "../paths.js";
import { boundText, untrustedResult, type ResultMeta } from "../untrusted.js";
import { fitJson, isBudgetError, knownPaths } from "./common.js";
import { defineTool } from "./define.js";

const KINDS = ["imports", "tests", "coChanged"] as const;
type Kind = (typeof KINDS)[number];

const MAX_PATH_CHARS = 300;
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'](\.{1,2}\/[^"'\n]{0,300}|\.{1,2})["']/g;
const REASONS: Record<Kind, string> = {
  imports: "imported by this file",
  tests: "test file that matches this file's name",
  coChanged: "changed in the same pull request, in the same directory",
};

const Input = z.strictObject({
  path: z.string().max(1024),
  kinds: z.array(z.enum(KINDS)).min(1).max(3).optional(),
  limit: z.number().int().min(1).max(20).default(8),
});

const TEST_SUFFIX = /[._-](test|spec)$/i;

/** `src/a/foo.test.ts` -> `foo`; `test_foo.py` -> `foo`; `foo_test.go` -> `foo`. */
function stemOf(p: string): string {
  const base = posix.basename(p);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return stem.replace(TEST_SUFFIX, "").replace(/^test_/i, "");
}
/** `coupons.service` is a test stem for `service`: equal, or ending in a separator plus it. */
const stemMatches = (testStem: string, stem: string): boolean =>
  testStem === stem || [".", "-", "_"].some((sep) => testStem.endsWith(sep + stem));
const isTestFile = (p: string): boolean => {
  const base = posix.basename(p);
  return (
    /[._-](test|spec)\.[^/]+$/i.test(base) || /^test_/i.test(base) || /_test\.[^/]+$/i.test(base)
  );
};

/** Resolves a relative import specifier to a file in `known`, trying TS/JS conventions. */
export function resolveImport(
  from: string,
  spec: string,
  known: ReadonlySet<string>,
): string | null {
  const joined = posix.normalize(posix.join(posix.dirname(from), spec));
  if (joined.startsWith("..") || joined === ".") return null;
  const tries = [
    joined,
    joined.replace(/\.(m|c)?js$/, ".ts"),
    joined.replace(/\.jsx$/, ".tsx"),
    ...EXTENSIONS.map((e) => joined + e),
    ...EXTENSIONS.map((e) => posix.join(joined, `index${e}`)),
  ];
  return tries.find((t) => known.has(t)) ?? null;
}

export function importSpecifiers(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(IMPORT_RE)) {
    if (m[1] !== undefined) out.add(m[1]);
    if (out.size >= 100) break;
  }
  return [...out];
}

export const findRelatedFilesTool = defineTool({
  name: "find_related_files",
  description:
    "Files related to one file of this pull request: `imports` (relative imports it makes, read " +
    "from the head), `tests` (test files matching its name) and `coChanged` (other files changed " +
    "in this same pull request in the same directory; repository history is not consulted). " +
    "Returns `{ path, relation, reason }` rows; `meta.truncated` means the list is incomplete.",
  input: Input,
  async run(ctx, args) {
    const input = Input.parse(args);
    const kinds = new Set<Kind>(input.kinds ?? KINDS);
    const known = await knownPaths(ctx);
    const [target] = checkPaths([input.path], known);
    if (target === undefined) throw new Error("unreachable");
    const rows: { path: string; relation: Kind }[] = [];
    const seen = new Set<string>([target]);
    const add = (path: string, relation: Kind): void => {
      if (!seen.has(path)) {
        seen.add(path);
        rows.push({ path, relation });
      }
    };
    let truncated = false;

    if (kinds.has("imports")) {
      try {
        const file = await ctx.github.getFileContent(ctx.pr, target, ctx.headSha);
        if (!file.binary) {
          for (const spec of importSpecifiers(file.content)) {
            const hit = resolveImport(target, spec, known);
            if (hit !== null) add(hit, "imports");
          }
        }
      } catch (err) {
        if (!isBudgetError(err)) throw err;
        truncated = true;
      }
    }
    if (kinds.has("tests")) {
      const stem = stemOf(target).toLowerCase();
      const tests = [...known]
        .filter((p) => isTestFile(p) && stemMatches(stemOf(p).toLowerCase(), stem))
        .sort((a, b) => a.length - b.length || a.localeCompare(b));
      for (const p of tests) add(p, "tests");
    }
    if (kinds.has("coChanged")) {
      const dir = posix.dirname(target);
      const peers = (await ctx.files())
        .filter((f) => posix.dirname(f.filename) === dir)
        .sort((a, b) => b.changes - a.changes || a.filename.localeCompare(b.filename));
      for (const f of peers) add(f.filename, "coChanged");
    }

    const shown = (n: number) =>
      rows.slice(0, n).map((r) => ({
        path: boundText(r.path, ctx.nonce, { maxChars: MAX_PATH_CHARS }),
        relation: r.relation,
        reason: REASONS[r.relation],
      }));
    const fit = fitJson(shown, Math.min(rows.length, input.limit));
    const meta: ResultMeta = {};
    if (truncated || fit.shrunk || rows.length > input.limit) meta.truncated = true;
    return untrustedResult(ctx.nonce, "find_related_files", fit.json, meta);
  },
});
