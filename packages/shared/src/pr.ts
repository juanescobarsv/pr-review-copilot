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

/** One file of a pull request as listed by GitHub. `patch` is absent for binary or huge files. */
export const ChangedFile = z.object({
  filename: z.string().min(1),
  status: ChangedFileStatus,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changes: z.number().int().nonnegative(),
  patch: z.string().optional(),
  previousFilename: z.string().optional(),
});
export type ChangedFile = z.infer<typeof ChangedFile>;
