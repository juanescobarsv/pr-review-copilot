import { z } from "zod";

/** Severity of a single review finding. */
export const Severity = z.enum(["info", "minor", "major", "critical"]);
export type Severity = z.infer<typeof Severity>;

/** Category of a finding; used to score evals per bug class. */
export const FindingCategory = z.enum([
  "bug",
  "security",
  "performance",
  "maintainability",
  "test",
  "style",
]);
export type FindingCategory = z.infer<typeof FindingCategory>;

/** One line-level comment the agent wants to post on a PR. */
export const ReviewComment = z
  .object({
    path: z.string().min(1),
    line: z.number().int().positive(),
    endLine: z.number().int().positive().optional(),
    severity: Severity,
    category: FindingCategory,
    title: z.string().min(1).max(120),
    body: z.string().min(1).max(4000),
    suggestion: z.string().max(4000).optional(),
    /** The model's own estimate (0-100) that this is a real defect in the changed code. */
    confidence: z.number().int().min(0).max(100).optional(),
    /** Set by the critic pass (never by the review model): did the diff support this finding? */
    verdict: z.enum(["supported", "unsupported"]).optional(),
  })
  .refine((c) => c.endLine === undefined || c.endLine >= c.line, {
    message: "endLine must be >= line",
    path: ["endLine"],
  });
export type ReviewComment = z.infer<typeof ReviewComment>;

/** The full structured output of one review run. */
export const ReviewResult = z.object({
  summary: z.string().min(1).max(2000),
  riskScore: z.number().int().min(0).max(100),
  comments: z.array(ReviewComment).max(50),
});
export type ReviewResult = z.infer<typeof ReviewResult>;

/** A GitHub pull request reference, e.g. parsed from a URL. */
export const PullRequestRef = z.object({
  owner: z
    .string()
    .min(1)
    .max(39)
    .refine((v) => v !== "." && v !== "..", { message: "Invalid owner" }),
  repo: z
    .string()
    .min(1)
    .max(100)
    .refine((v) => v !== "." && v !== "..", { message: "Invalid repo" }),
  number: z.number().int().positive().max(2147483647),
});
export type PullRequestRef = z.infer<typeof PullRequestRef>;

const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;

/** Parses a github.com pull request URL. Returns null for anything else. */
export function parsePullRequestUrl(url: string): PullRequestRef | null {
  const m = PR_URL.exec(url.trim());
  if (!m) return null;
  const parsed = PullRequestRef.safeParse({ owner: m[1], repo: m[2], number: Number(m[3]) });
  return parsed.success ? parsed.data : null;
}
