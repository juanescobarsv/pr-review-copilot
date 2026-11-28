import { RepoPath } from "@prc/shared";

/** Raised for invalid model input; the message is fixed text and is safe to return. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

/**
 * Validates tool `path` inputs before any GitHub call: each must satisfy `RepoPath` (no absolute
 * paths, `.`/`..` segments, NUL or newlines) and belong to `allowed`, the PR's own tree. The
 * offending path is never echoed back.
 */
export function checkPaths(paths: readonly string[], allowed: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    if (!RepoPath.safeParse(p).success) throw new ToolInputError("Invalid repository path");
    if (!allowed.has(p)) throw new ToolInputError("Path is not part of this pull request");
    out.add(p);
  }
  return [...out];
}
