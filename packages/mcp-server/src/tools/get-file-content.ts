import { Buffer } from "node:buffer";
import { RepoPath } from "@prc/shared";
import { z } from "zod";
import { ToolInputError, checkPaths } from "../paths.js";
import { LINE_CUT_MARKER, boundTextCut, untrustedResult, type ResultMeta } from "../untrusted.js";
import { defineTool } from "./define.js";

export const MAX_FILE_LINES = 400;
/** Total bytes of file text per call, measured after neutralization. */
export const MAX_FILE_BYTES = 30_000;
const MAX_LINE_CHARS = 2000;

const Input = z
  .strictObject({
    path: z.string().max(1024),
    ref: z.enum(["head", "base"]).default("head"),
    startLine: z.number().int().min(1).max(10_000_000).default(1),
    endLine: z.number().int().min(1).max(10_000_000).optional(),
  })
  .refine((v) => v.endLine === undefined || v.endLine >= v.startLine, {
    message: "endLine must be >= startLine",
    path: ["endLine"],
  });

export const getFileContentTool = defineTool({
  name: "get_file_content",
  description:
    "Line-numbered text of one file at the PR head (`ref: head`, default) or base. At most 400 " +
    "lines per call: use `startLine`/`endLine`, and follow `meta.nextStartLine` for the rest. " +
    "`path` must be a file of this pull request's tree.",
  input: Input,
  async run(ctx, args) {
    const input = Input.parse(args);
    // Validate the path against the PR tree before any file read. The base ref is checked against
    // the head tree plus the PR's removed/renamed files: the base tree is never fetched.
    const [files, tree] = await Promise.all([ctx.files(), ctx.tree()]);
    const allowed = new Set<string>();
    for (const e of tree.entries) if (e.type === "blob") allowed.add(e.path);
    for (const f of files) {
      if (input.ref === "head" ? f.status !== "removed" : f.status !== "added") {
        allowed.add(input.ref === "head" ? f.filename : (f.previousFilename ?? f.filename));
      }
    }
    const [path] = checkPaths([input.path], allowed);
    if (path === undefined || !RepoPath.safeParse(path).success) {
      throw new ToolInputError("Invalid repository path");
    }
    const info = await ctx.info();
    const file = await ctx.github.getFileContent(
      ctx.pr,
      path,
      input.ref === "head" ? ctx.headSha : info.baseSha,
    );
    if (file.binary) throw new ToolInputError("Binary files cannot be read");

    const lines = file.content.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    const start = input.startLine;
    const wantEnd = Math.min(
      input.endLine ?? start + MAX_FILE_LINES - 1,
      start + MAX_FILE_LINES - 1,
      lines.length,
    );
    // Neutralize and cap each line first, then fill the byte budget with whole lines.
    const out: string[] = [];
    let bytes = 0;
    let n = start;
    let linesCut = 0;
    for (; n <= wantEnd; n++) {
      const bounded = boundTextCut(lines[n - 1] ?? "", ctx.nonce, {
        maxChars: MAX_LINE_CHARS,
        marker: LINE_CUT_MARKER,
      });
      const row = `${n}\t${bounded.text}`;
      const size = Buffer.byteLength(row) + 1;
      if (bytes + size > MAX_FILE_BYTES && out.length > 0) break;
      out.push(row);
      if (bounded.cut) linesCut++;
      bytes += size;
    }
    const last = n - 1;
    // Only server-built numbers, booleans and the ref enum: never the path or other PR text.
    const meta: ResultMeta = {
      ref: input.ref,
      startLine: start,
      endLine: out.length === 0 ? start : last,
      totalLines: lines.length,
    };
    if (out.length > 0 && last < lines.length) meta.nextStartLine = last + 1;
    if (linesCut > 0) meta.linesCut = linesCut;
    if (file.truncated) meta.fileTruncated = true;
    return untrustedResult(ctx.nonce, "get_file_content", out.join("\n"), meta, MAX_FILE_BYTES);
  },
});
