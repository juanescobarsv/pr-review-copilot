import { z } from "zod";
/** Severity of a single review finding. */
export declare const Severity: z.ZodEnum<{
    info: "info";
    minor: "minor";
    major: "major";
    critical: "critical";
}>;
export type Severity = z.infer<typeof Severity>;
/** Category of a finding; used to score evals per bug class. */
export declare const FindingCategory: z.ZodEnum<{
    bug: "bug";
    security: "security";
    performance: "performance";
    maintainability: "maintainability";
    test: "test";
    style: "style";
}>;
export type FindingCategory = z.infer<typeof FindingCategory>;
/** One line-level comment the agent wants to post on a PR. */
export declare const ReviewComment: z.ZodObject<{
    path: z.ZodString;
    line: z.ZodNumber;
    endLine: z.ZodOptional<z.ZodNumber>;
    severity: z.ZodEnum<{
        info: "info";
        minor: "minor";
        major: "major";
        critical: "critical";
    }>;
    category: z.ZodEnum<{
        bug: "bug";
        security: "security";
        performance: "performance";
        maintainability: "maintainability";
        test: "test";
        style: "style";
    }>;
    title: z.ZodString;
    body: z.ZodString;
    suggestion: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type ReviewComment = z.infer<typeof ReviewComment>;
/** The full structured output of one review run. */
export declare const ReviewResult: z.ZodObject<{
    summary: z.ZodString;
    riskScore: z.ZodNumber;
    comments: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        line: z.ZodNumber;
        endLine: z.ZodOptional<z.ZodNumber>;
        severity: z.ZodEnum<{
            info: "info";
            minor: "minor";
            major: "major";
            critical: "critical";
        }>;
        category: z.ZodEnum<{
            bug: "bug";
            security: "security";
            performance: "performance";
            maintainability: "maintainability";
            test: "test";
            style: "style";
        }>;
        title: z.ZodString;
        body: z.ZodString;
        suggestion: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type ReviewResult = z.infer<typeof ReviewResult>;
/** A GitHub pull request reference, e.g. parsed from a URL. */
export declare const PullRequestRef: z.ZodObject<{
    owner: z.ZodString;
    repo: z.ZodString;
    number: z.ZodNumber;
}, z.core.$strip>;
export type PullRequestRef = z.infer<typeof PullRequestRef>;
/** Parses a github.com pull request URL. Returns null for anything else. */
export declare function parsePullRequestUrl(url: string): PullRequestRef | null;
