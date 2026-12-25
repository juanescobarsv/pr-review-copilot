import { RepoPath, truncate, type ChangedFile } from "@prc/shared";

/** Oversize thresholds from the PRD: above either, only the top-ranked files are reviewed. */
export const MAX_REVIEW_FILES = 60;
export const MAX_REVIEW_CHANGED_LINES = 3000;
const MAX_SKIPPED_REPORTED = 500;
const MAX_SKIPPED_NAME = 500;

const LOCKFILE =
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock|go\.sum)$/;
const GENERATED =
  /(\.min\.(js|css)$|\.map$|\.snap$|\.generated\.|\.pb\.go$|_pb2\.py$|(^|\/)__generated__\/|(^|\/)drizzle\/meta\/)/;
const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|tar|7z|woff2?|ttf|otf|eot|mp[34]|mov|wasm|bin|exe|so|dylib|class|jar)$/i;

export const isLockfile = (path: string): boolean => LOCKFILE.test(path);
export const isGenerated = (path: string): boolean => isLockfile(path) || GENERATED.test(path);

export function isBinary(file: ChangedFile): boolean {
  if (BINARY_EXT.test(file.filename)) return true;
  // GitHub omits the patch and reports zero changes for binary files.
  return file.patch === undefined && file.changes === 0 && file.status !== "renamed";
}

export interface ReviewScope {
  /** Files the model should review, in path order. */
  selected: ChangedFile[];
  /** Names left out (lockfiles, generated, binary, invalid, over budget): at most 500 names of
   * at most 500 chars each. Anything skipped is listed here even when `partial` stays false. */
  skippedFiles: string[];
  /** True when content was lost to a size limit or missing patch, so the run is `partial`. */
  partial: boolean;
}

/**
 * Picks the files worth reviewing. Lockfiles, generated and binary files and names failing
 * `RepoPath` are always skipped. Above 60 files or 3,000 changed lines, files are ranked by size
 * (then path) and kept greedily within both limits; when none fits, the largest is kept alone.
 * A file with changes but no patch (dropped by the adapter's total patch budget) is skipped and
 * also marks the result partial.
 */
export function selectReviewableFiles(files: readonly ChangedFile[]): ReviewScope {
  const skipped: string[] = [];
  let partial = false;
  const candidates: ChangedFile[] = [];
  for (const f of files) {
    if (!RepoPath.safeParse(f.filename).success || isGenerated(f.filename) || isBinary(f)) {
      skipped.push(f.filename);
    } else if (f.patch === undefined) {
      skipped.push(f.filename);
      // A pure rename has no patch because nothing changed: no content was lost.
      if (f.changes > 0) partial = true;
    } else {
      candidates.push(f);
    }
  }
  const total = candidates.reduce((n, f) => n + f.changes, 0);
  let selected = candidates;
  if (candidates.length > MAX_REVIEW_FILES || total > MAX_REVIEW_CHANGED_LINES) {
    selected = [];
    let lines = 0;
    const ranked = [...candidates].sort(
      (a, b) => b.changes - a.changes || a.filename.localeCompare(b.filename),
    );
    for (const f of ranked) {
      if (selected.length < MAX_REVIEW_FILES && lines + f.changes <= MAX_REVIEW_CHANGED_LINES) {
        selected.push(f);
        lines += f.changes;
      } else {
        skipped.push(f.filename);
      }
    }
    // Every file is over the line limit: review the largest one rather than report nothing to
    // review. get_pr_diff pages its output, so one large file stays bounded.
    const [largest] = ranked;
    if (selected.length === 0 && largest) {
      selected.push(largest);
      skipped.splice(skipped.indexOf(largest.filename), 1);
    }
    partial = true;
  }
  selected = [...selected].sort((a, b) => a.filename.localeCompare(b.filename));
  return {
    selected,
    skippedFiles: skipped.slice(0, MAX_SKIPPED_REPORTED).map((n) => truncate(n, MAX_SKIPPED_NAME)),
    partial,
  };
}
