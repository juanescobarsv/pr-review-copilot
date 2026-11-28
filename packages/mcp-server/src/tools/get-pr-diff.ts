import { createHash } from "node:crypto";
import { parsePatch, type ChangedFile, type DiffLine, type Hunk } from "@prc/shared";
import { z } from "zod";
import { ToolInputError, checkPaths } from "../paths.js";
import { LINE_CUT_MARKER, boundTextCut, untrustedResult, type ResultMeta } from "../untrusted.js";
import { defineTool, type ToolContext } from "./define.js";

/** Cap on one response; the rest is reachable through `nextCursor`. */
export const MAX_DIFF_BYTES = 30_000;
const MAX_ROW_CHARS = 2000;
const MAX_NAME_CHARS = 300;

/** Neutralizes and cuts one PR-derived string (nonce, delimiters and separators handled). */
type Safe = (text: string, maxChars: number) => { text: string; cut: boolean };
/** GitHub patches already carry this many context lines per hunk. */
const PATCH_CONTEXT = 3;

const Input = z.strictObject({
  paths: z.array(z.string().max(1024)).min(1).max(10).optional(),
  contextLines: z.number().int().min(0).max(10).default(PATCH_CONTEXT),
  cursor: z
    .string()
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

interface Row {
  file: string;
  header: boolean;
  text: string;
  /** The row (or its name) was cut at its character cap and carries the line-cut marker. */
  cut?: boolean;
}

function trimContext(lines: DiffLine[], keep: number): DiffLine[] {
  const near = new Array<boolean>(lines.length).fill(false);
  let lastChange = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]?.type !== "context") lastChange = i;
    if (i - lastChange <= keep) near[i] = true;
  }
  lastChange = Infinity;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]?.type !== "context") lastChange = i;
    if (lastChange - i <= keep) near[i] = true;
  }
  return lines.filter((_, i) => near[i]);
}

/** Splits file text into lines; a trailing newline does not create a phantom empty line. */
function splitLines(content: string): string[] {
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Adds up to `extra` head-file context lines around each hunk, never overlapping a neighbour. */
function expandHunks(hunks: Hunk[], headLines: string[], extra: number): DiffLine[][] {
  const span = (h: Hunk): [number, number] | null => {
    const nums = h.lines.flatMap((l) => (l.newLine === null ? [] : [l.newLine]));
    const first = nums[0];
    const last = nums[nums.length - 1];
    return first === undefined || last === undefined ? null : [first, last];
  };
  const ctx = (n: number): DiffLine => ({
    type: "context",
    oldLine: null,
    newLine: n,
    text: headLines[n - 1] ?? "",
  });
  return hunks.map((h, i) => {
    const mine = span(h);
    if (mine === null) return h.lines;
    const prevEnd = (i > 0 ? span(hunks[i - 1] as Hunk)?.[1] : 0) ?? 0;
    const nextStart =
      (i + 1 < hunks.length ? span(hunks[i + 1] as Hunk)?.[0] : undefined) ?? headLines.length + 1;
    const before: DiffLine[] = [];
    for (let n = Math.max(prevEnd + 1, mine[0] - extra); n < mine[0]; n++) before.push(ctx(n));
    const after: DiffLine[] = [];
    for (let n = mine[1] + 1; n <= Math.min(nextStart - 1, mine[1] + extra, headLines.length); n++)
      after.push(ctx(n));
    return [...before, ...h.lines, ...after];
  });
}

function renderLine(l: DiffLine, safe: Safe): { text: string; cut: boolean } {
  const mark = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
  const bounded = safe(l.text, MAX_ROW_CHARS);
  const text =
    `${l.newLine === null ? "" : String(l.newLine)}`.padStart(5) + ` ${mark} ${bounded.text}`;
  return { text, cut: bounded.cut };
}

function renderFile(f: ChangedFile, hunkLines: DiffLine[][], safe: Safe): Row[] {
  const bounded = safe(f.filename, MAX_NAME_CHARS);
  const name = bounded.text;
  const head = `=== ${name} (${f.status}, +${f.additions} -${f.deletions}) ===`;
  const rows: Row[] = [{ file: name, header: true, text: head, cut: bounded.cut }];
  for (const lines of hunkLines) {
    const nums = lines.flatMap((l) => (l.newLine === null ? [] : [l.newLine]));
    const range =
      nums.length === 0 ? "deletions only" : `new lines ${nums[0]}-${nums[nums.length - 1]}`;
    rows.push({ file: name, header: false, text: `@@ ${range} @@` });
    for (const l of lines) rows.push({ file: name, header: false, ...renderLine(l, safe) });
  }
  return rows;
}

const encodeCursor = (offset: number, key: string): string =>
  Buffer.from(JSON.stringify({ o: offset, k: key })).toString("base64url");

function decodeCursor(cursor: string, key: string): number {
  try {
    const raw: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const parsed = z.object({ o: z.number().int().min(0), k: z.string() }).parse(raw);
    if (parsed.k === key) return parsed.o;
  } catch {
    // fall through to the fixed error
  }
  throw new ToolInputError("Invalid cursor: repeat the same paths and contextLines");
}

async function select(ctx: ToolContext, paths: string[] | undefined): Promise<ChangedFile[]> {
  if (paths === undefined) return (await ctx.scope()).selected;
  const files = await ctx.files();
  const allowed = new Set(files.map((f) => f.filename));
  const wanted = new Set(checkPaths(paths, allowed));
  return files.filter((f) => wanted.has(f.filename));
}

export const getPrDiffTool = defineTool({
  name: "get_pr_diff",
  description:
    "Unified diff hunks of the pull request with new-file line numbers (the numbers to use in " +
    "review comments). Optional `paths` (up to 10 changed files) narrows it; without `paths` all " +
    "reviewable files are returned. Output is capped at 30 KB per call: when `meta.nextCursor` is " +
    "present, call again with the same arguments plus that cursor. `contextLines` (0-10, default " +
    "3) above 3 needs `paths`.",
  input: Input,
  async run(ctx, args) {
    const input = Input.parse(args);
    const files = await select(ctx, input.paths);
    // Wider context needs the head file, so it is only honoured for an explicit short path list.
    const context =
      input.paths === undefined ? Math.min(input.contextLines, PATCH_CONTEXT) : input.contextLines;
    const key = createHash("sha256")
      .update(JSON.stringify([files.map((f) => f.filename), context]))
      .digest("hex")
      .slice(0, 12);
    const offset = input.cursor === undefined ? 0 : decodeCursor(input.cursor, key);

    const safe: Safe = (text, maxChars) =>
      boundTextCut(text, ctx.nonce, { maxChars, marker: LINE_CUT_MARKER });
    const rows: Row[] = [];
    for (const f of files) {
      if (f.patch === undefined) {
        const bounded = safe(f.filename, MAX_NAME_CHARS);
        rows.push({
          file: bounded.text,
          header: true,
          text: `=== ${bounded.text} (${f.status}): no patch available ===`,
          cut: bounded.cut,
        });
        continue;
      }
      const hunks = parsePatch(f.patch);
      let hunkLines: DiffLine[][];
      if (context > PATCH_CONTEXT && f.status !== "removed") {
        const head = await ctx.github.getFileContent(ctx.pr, f.filename, ctx.headSha);
        hunkLines = expandHunks(hunks, splitLines(head.content), context - PATCH_CONTEXT);
      } else if (context < PATCH_CONTEXT) {
        hunkLines = hunks.map((h) => trimContext(h.lines, context));
      } else {
        hunkLines = hunks.map((h) => h.lines);
      }
      rows.push(...renderFile(f, hunkLines, safe));
    }

    if (offset > rows.length)
      throw new ToolInputError("Invalid cursor: repeat the same paths and contextLines");
    const out: string[] = [];
    let bytes = 0;
    let i = offset;
    let linesCut = 0;
    const first = rows[offset];
    if (first !== undefined && !first.header) {
      out.push(`=== ${first.file} (continued) ===`);
      bytes += Buffer.byteLength(out[0] ?? "") + 1;
    }
    for (; i < rows.length; i++) {
      const text = rows[i]?.text ?? "";
      const size = Buffer.byteLength(text) + 1;
      if (bytes + size > MAX_DIFF_BYTES && i > offset) break;
      out.push(text);
      if (rows[i]?.cut) linesCut++;
      bytes += size;
    }
    const meta: ResultMeta = { files: files.length, contextLines: context };
    if (linesCut > 0) meta.linesCut = linesCut;
    if (i < rows.length) meta.nextCursor = encodeCursor(i, key);
    if (files.length === 0) out.push("(no reviewable files)");
    return untrustedResult(ctx.nonce, "get_pr_diff", out.join("\n"), meta, MAX_DIFF_BYTES);
  },
});
