import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GitHubError, GitSha, type GitHubReadPort, type PullRequestRef } from "@prc/shared";
import { selectReviewableFiles, type ReviewScope } from "./scope.js";
import { registerTools, type ToolContext } from "./tools/registry.js";
import { assertNonce, createNonce } from "./untrusted.js";

/** Name of the MCP server mounted by engines. */
export const REPO_CONTEXT_SERVER_NAME = "repo-context";

export interface RepoContextServerOptions {
  github: GitHubReadPort;
  pr: PullRequestRef;
  /** The PR head commit the run reviews; reads are pinned to it. */
  headSha: string;
  /** Fixes the nonce (16 to 64 hex chars) instead of a random one, so tests can assert on it. */
  nonce?: string;
  /** Called once when the review scope is first computed, so the run can be flagged `partial`. */
  onScope?: (scope: ReviewScope) => void;
}

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return () => {
    if (!cached) {
      const p = load();
      cached = p;
      // A failed read is retried by the next call instead of being cached forever.
      p.catch(() => {
        if (cached === p) cached = undefined;
      });
    }
    return cached;
  };
}

/** Builds the `repo-context` MCP server bound to one PR and head SHA. */
export function createRepoContextServer(opts: RepoContextServerOptions): McpServer {
  const { github, pr } = opts;
  const headSha = GitSha.parse(opts.headSha);
  if (opts.nonce !== undefined) assertNonce(opts.nonce);
  const info = once(async () => {
    const data = await github.getPullRequest(pr);
    // The head moved since the run started: refuse rather than mix two commits.
    if (data.headSha !== headSha) throw new GitHubError("unprocessable");
    return data;
  });
  // Awaiting info() first means every tool checks that the head SHA has not moved.
  const files = once(async () => {
    await info();
    return github.listChangedFiles(pr, headSha);
  });
  const tree = once(async () => {
    await info();
    return github.getTree(pr, headSha);
  });
  const scope = once(async () => {
    const result = selectReviewableFiles(await files());
    opts.onScope?.(result);
    return result;
  });
  const ctx: ToolContext = {
    github,
    pr,
    headSha,
    nonce: opts.nonce ?? createNonce(),
    info,
    files,
    tree,
    scope,
  };
  const server = new McpServer({ name: REPO_CONTEXT_SERVER_NAME, version: "0.1.0" });
  registerTools(server, ctx);
  return server;
}
