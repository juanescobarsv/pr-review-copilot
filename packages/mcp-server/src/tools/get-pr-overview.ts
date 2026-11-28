import { z } from "zod";
import { isGenerated } from "../scope.js";
import { Buffer } from "node:buffer";
import { MAX_RESULT_BYTES, boundText, untrustedResult } from "../untrusted.js";
import { defineTool } from "./define.js";

const MAX_BODY = 4000;
const MAX_LISTED_FILES = 100;
const MAX_LISTED_SKIPPED = 50;
const MAX_NAME_CHARS = 200;
const MAX_FIELD_CHARS = 300;
const MAX_LABELS = 20;

export const getPrOverviewTool = defineTool({
  name: "get_pr_overview",
  description:
    "Title, description, author, base/head SHA, labels and the changed files (status, additions, " +
    "deletions, generated flag) of the pull request under review. Call this first.",
  input: z.strictObject({}),
  async run(ctx) {
    const [info, files, scope] = await Promise.all([ctx.info(), ctx.files(), ctx.scope()]);
    // Every PR-derived string is neutralized and cut before JSON encoding.
    const text = (s: string, max = MAX_FIELD_CHARS) => boundText(s, ctx.nonce, { maxChars: max });
    const name = (s: string) => text(s, MAX_NAME_CHARS);
    const selected = new Set(scope.selected);
    const skipped = new Set(scope.skippedFiles.map(name));
    // Reviewable files first, then the skipped ones, so a long list cuts the least useful tail.
    const all = [...scope.selected, ...files.filter((f) => !selected.has(f))];
    const build = (nFiles: number, nSkipped: number) => {
      const ordered = all.slice(0, nFiles);
      return {
        title: text(info.title),
        body: info.body === null ? null : boundText(info.body, ctx.nonce, { maxChars: MAX_BODY }),
        author: info.author === null ? null : text(info.author),
        state: info.state,
        draft: info.draft,
        baseSha: info.baseSha,
        headSha: info.headSha,
        baseRef: text(info.baseRef),
        headRef: text(info.headRef),
        labels: info.labels.slice(0, MAX_LABELS).map((l) => text(l, 100)),
        totals: {
          files: info.changedFiles,
          additions: info.additions,
          deletions: info.deletions,
          commits: info.commits,
        },
        files: ordered.map((f) => {
          const path = name(f.filename);
          return {
            path,
            status: f.status,
            additions: f.additions,
            deletions: f.deletions,
            generated: isGenerated(f.filename),
            skipped: skipped.has(path),
          };
        }),
        filesListed: ordered.length,
        partial: scope.partial,
        skippedCount: scope.skippedFiles.length,
        skippedFiles: scope.skippedFiles.slice(0, nSkipped).map(name),
      };
    };
    // Shrink the lists (never cut JSON mid-string) until the encoded result fits the budget.
    let nFiles = MAX_LISTED_FILES;
    let nSkipped = MAX_LISTED_SKIPPED;
    let json = JSON.stringify(build(nFiles, nSkipped), null, 2);
    while (Buffer.byteLength(json) > MAX_RESULT_BYTES - 1000 && nFiles > 0) {
      nFiles = Math.floor(nFiles / 2);
      nSkipped = Math.floor(nSkipped / 2);
      json = JSON.stringify(build(nFiles, nSkipped), null, 2);
    }
    return untrustedResult(ctx.nonce, "get_pr_overview", json);
  },
});
