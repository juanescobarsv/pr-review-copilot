import { z } from "zod";

export const ChangedFileStatus = z.enum([
  "added",
  "removed",
  "modified",
  "renamed",
  "copied",
  "changed",
  "unchanged",
]);
export type ChangedFileStatus = z.infer<typeof ChangedFileStatus>;

/** Full git object id: 40 hex (SHA-1) or 64 hex (SHA-256). */
export const GitSha = z
  .string()
  .regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, { message: "Invalid git SHA" });
export type GitSha = z.infer<typeof GitSha>;

/** A repository-relative path: no absolute paths, `.`/`..` segments, NUL or newlines. */
export const RepoPath = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (p) =>
      !p.startsWith("/") &&
      !/[\0\r\n]/.test(p) &&
      !p.split("/").some((seg) => seg === "." || seg === ".."),
    { message: "Invalid repository path" },
  );

/** Upper bound on one file patch kept in memory; adapters drop larger patches. */
export const MAX_PATCH_CHARS = 500_000;

/** One file of a pull request as listed by GitHub. `patch` is absent for binary or huge files. */
export const ChangedFile = z.object({
  filename: RepoPath,
  status: ChangedFileStatus,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changes: z.number().int().nonnegative(),
  patch: z.string().max(MAX_PATCH_CHARS).optional(),
  previousFilename: RepoPath.optional(),
});
export type ChangedFile = z.infer<typeof ChangedFile>;
