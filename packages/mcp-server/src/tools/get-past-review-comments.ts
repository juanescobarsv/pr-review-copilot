import { z } from "zod";
import { checkPaths } from "../paths.js";
import { LINE_CUT_MARKER, boundText, untrustedResult, type ResultMeta } from "../untrusted.js";
import { fitJson, isBudgetError, knownPaths } from "./common.js";
import { defineTool } from "./define.js";

export const MAX_COMMENT_BODY = 500;

const Input = z.strictObject({
  paths: z.array(z.string().max(1024)).max(10).optional(),
  limit: z.number().int().min(1).max(30).default(15),
});

export const getPastReviewCommentsTool = defineTool({
  name: "get_past_review_comments",
  description:
    "Earlier human review comments on this pull request (bots are excluded), newest first, " +
    "optionally only on the given paths. Bodies are cut at 500 characters. `meta.truncated` " +
    "means the list is incomplete.",
  input: Input,
  async run(ctx, args) {
    const input = Input.parse(args);
    const wanted =
      input.paths === undefined || input.paths.length === 0
        ? null
        : new Set(checkPaths(input.paths, await knownPaths(ctx)));
    let truncated = false;
    let comments: Awaited<ReturnType<typeof ctx.github.listReviewComments>> = [];
    try {
      comments = await ctx.github.listReviewComments(ctx.pr, ctx.headSha);
    } catch (err) {
      if (!isBudgetError(err)) throw err;
      truncated = true;
    }
    const humans = comments
      .filter((c) => !c.authorIsBot && (wanted === null || wanted.has(c.path)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    const text = (s: string, max: number) => boundText(s, ctx.nonce, { maxChars: max });
    const shown = (n: number) =>
      humans.slice(0, n).map((c) => ({
        path: text(c.path, 300),
        line: c.line,
        author: c.author === null ? null : text(c.author, 100),
        createdAt: text(c.createdAt, 64),
        body: boundText(c.body, ctx.nonce, { maxChars: MAX_COMMENT_BODY, marker: LINE_CUT_MARKER }),
      }));
    const fit = fitJson(shown, Math.min(humans.length, input.limit));
    const meta: ResultMeta = {};
    if (truncated || fit.shrunk || humans.length > input.limit) meta.truncated = true;
    return untrustedResult(ctx.nonce, "get_past_review_comments", fit.json, meta);
  },
});
