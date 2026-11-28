import { z } from "zod";
import { checkPaths } from "../paths.js";
import { boundText, untrustedResult, type ResultMeta } from "../untrusted.js";
import { fitJson, isBudgetError, knownPaths } from "./common.js";
import { defineTool } from "./define.js";

/** GitHub looks for CODEOWNERS in these places, in this order. */
export const CODEOWNERS_LOCATIONS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"];
const MAX_RULES = 2000;
const MAX_PATTERN = 200;
const MAX_OWNERS = 10;
const MAX_OWNER_CHARS = 100;
const MAX_COMMITTERS = 5;

export interface CodeownersRule {
  pattern: string;
  owners: string[];
  segments: string[];
  dirOnly: boolean;
}

/** Parses CODEOWNERS text; malformed or oversize lines are skipped. */
export function parseCodeowners(text: string): CodeownersRule[] {
  const rules: CodeownersRule[] = [];
  for (const raw of text.split("\n")) {
    if (rules.length >= MAX_RULES) break;
    const line = raw.replace(/\r$/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const [pattern, ...rest] = line.split(/\s+/);
    if (pattern === undefined || pattern.length > MAX_PATTERN) continue;
    const owners: string[] = [];
    for (const tok of rest) {
      if (tok.startsWith("#")) break;
      if (owners.length < MAX_OWNERS) owners.push(tok.slice(0, MAX_OWNER_CHARS));
    }
    const dirOnly = pattern.endsWith("/");
    const core = pattern.replace(/^\//, "").replace(/\/$/, "");
    if (core === "") continue;
    // A slash at the start or in the middle anchors the pattern to the repository root.
    const anchored = pattern.startsWith("/") || core.includes("/");
    const segments = core.split("/");
    rules.push({ pattern, owners, segments: anchored ? segments : ["**", ...segments], dirOnly });
  }
  return rules;
}

/** Glob match of one path segment (`*` and `?`), iterative: no regex, no backtracking blowup. */
function segmentMatch(glob: string, seg: string): boolean {
  let g = 0;
  let s = 0;
  let star = -1;
  let mark = 0;
  while (s < seg.length) {
    if (g < glob.length && (glob[g] === "?" || glob[g] === seg[s])) {
      g++;
      s++;
    } else if (g < glob.length && glob[g] === "*") {
      star = g++;
      mark = s;
    } else if (star >= 0) {
      g = star + 1;
      s = ++mark;
    } else return false;
  }
  while (g < glob.length && glob[g] === "*") g++;
  return g === glob.length;
}

/** Matches segments with `**` spanning zero or more; memoized, O(patterns x path). */
function matchSegments(pat: readonly string[], path: readonly string[]): boolean {
  const memo = new Map<number, boolean>();
  const go = (i: number, j: number): boolean => {
    const key = i * (path.length + 1) + j;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let res: boolean;
    if (i === pat.length)
      res = true; // a matched directory covers everything below it
    else if (pat[i] === "**") res = go(i + 1, j) || (j < path.length && go(i, j + 1));
    else res = j < path.length && segmentMatch(pat[i] ?? "", path[j] ?? "") && go(i + 1, j + 1);
    memo.set(key, res);
    return res;
  };
  return go(0, 0);
}

/** The last matching rule wins, as on GitHub. */
export function matchCodeowners(
  rules: readonly CodeownersRule[],
  path: string,
): CodeownersRule | null {
  const segs = path.split("/");
  const dirs = segs.slice(0, -1);
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (rule && matchSegments(rule.segments, rule.dirOnly ? dirs : segs)) return rule;
  }
  return null;
}

const Input = z.strictObject({
  paths: z.array(z.string().max(1024)).min(1).max(10),
});

interface Row {
  path: string;
  codeowners: { pattern: string; owners: string[] } | null;
  committers: { login: string | null; name: string; commits: number }[] | null;
}

export const getOwnershipTool = defineTool({
  name: "get_ownership",
  description:
    "For 1 to 10 files of this pull request: the matching CODEOWNERS rule (last match wins) and " +
    "the top recent committers of each path. `committers: null` means they were not fetched " +
    "(`meta.truncated`: the per-run GitHub request budget ran out).",
  input: Input,
  async run(ctx, args) {
    const input = Input.parse(args);
    const known = await knownPaths(ctx);
    const paths = checkPaths(input.paths, known);
    const tree = await ctx.tree();
    const blobs = new Set(tree.entries.filter((e) => e.type === "blob").map((e) => e.path));
    // One tree lookup finds the file: no probing of paths.
    const location = CODEOWNERS_LOCATIONS.find((p) => blobs.has(p));
    let truncated = false;
    let rules: CodeownersRule[] = [];
    if (location !== undefined) {
      try {
        const file = await ctx.github.getFileContent(ctx.pr, location, ctx.headSha);
        if (!file.binary) rules = parseCodeowners(file.content);
        if (file.truncated) truncated = true;
      } catch (err) {
        if (!isBudgetError(err)) throw err;
        truncated = true;
      }
    }
    const rows: Row[] = [];
    let budgetLeft = true;
    for (const path of paths) {
      const rule = matchCodeowners(rules, path);
      let committers: Row["committers"] = null;
      if (budgetLeft) {
        try {
          const authors = await ctx.github.listCommitAuthors(ctx.pr, ctx.headSha, path);
          committers = authors.slice(0, MAX_COMMITTERS).map((a) => ({
            login: a.login,
            name: a.name,
            commits: a.commits,
          }));
        } catch (err) {
          if (!isBudgetError(err)) throw err;
          budgetLeft = false;
          truncated = true;
        }
      }
      rows.push({
        path,
        codeowners: rule === null ? null : { pattern: rule.pattern, owners: rule.owners },
        committers,
      });
    }
    const text = (s: string, max: number) => boundText(s, ctx.nonce, { maxChars: max });
    const shown = (n: number) => ({
      codeownersFile: location ?? null,
      treeTruncated: tree.truncated,
      paths: rows.map((r) => ({
        path: text(r.path, 300),
        codeowners:
          r.codeowners === null
            ? null
            : {
                pattern: text(r.codeowners.pattern, MAX_PATTERN),
                owners: r.codeowners.owners.map((o) => text(o, MAX_OWNER_CHARS)),
              },
        committers:
          r.committers === null
            ? null
            : r.committers.slice(0, n).map((c) => ({
                login: c.login === null ? null : text(c.login, 100),
                name: text(c.name, 200),
                commits: c.commits,
              })),
      })),
    });
    const fit = fitJson(shown, MAX_COMMITTERS);
    const meta: ResultMeta = {};
    if (truncated || fit.shrunk) meta.truncated = true;
    return untrustedResult(ctx.nonce, "get_ownership", fit.json, meta);
  },
});
