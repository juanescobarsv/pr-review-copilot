import { z } from "zod";
import { CommitAuthor, ExistingReviewComment } from "./github.js";
import { FindingCategory, Severity } from "./review.js";

/** Slug shared by sample ids and dataset case ids; safe to join into a path. */
export const CaseId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, { message: "Invalid case id" });

/** One planted defect. `categories` lists every acceptable class (ADR-021). */
export const EvalLabel = z
  .object({
    id: z.string().min(1),
    path: z.string().min(1),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    severity: Severity,
    categories: z.array(FindingCategory).min(1),
    description: z.string().min(1),
  })
  .refine((l) => l.endLine >= l.startLine, {
    message: "endLine must be >= startLine",
    path: ["endLine"],
  });
export type EvalLabel = z.infer<typeof EvalLabel>;

/**
 * `evals/dataset/v1/cases/<id>/case.json`: PR metadata, flags and labels. T08 adds
 * `EvalCaseResult` and `EvalRunSummary` beside it.
 */
export const EvalCase = z.object({
  id: CaseId,
  pr: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullable(),
    author: z.string().nullable().optional(),
    labels: z.array(z.string()).optional(),
    headRef: z.string().optional(),
    baseRef: z.string().optional(),
    commits: z.number().int().positive().optional(),
  }),
  flags: z.object({ sample: z.boolean(), smoke: z.boolean(), sandbox: z.boolean() }),
  /** Base files the head removes (the head directory can only add or replace files). */
  deleted: z.array(z.string()).default([]),
  labels: z.array(EvalLabel),
  comments: z.array(ExistingReviewComment).default([]),
  commitAuthors: z.array(CommitAuthor).default([]),
  pathAuthors: z.record(z.string(), z.array(CommitAuthor)).default({}),
});
export type EvalCase = z.infer<typeof EvalCase>;
