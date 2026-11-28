import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parsePullRequestUrl, type GitHubReadPort, type PullRequestRef } from "@prc/shared";
import { FixtureGitHubAdapter } from "./github/fixture.js";
import { loadFixtureDir } from "./github/fixture-fs.js";
import { OctokitReadAdapter } from "./github/octokit.js";
import { createRepoContextServer } from "./server.js";

/** Usage text is fixed: argument values are never echoed (they may be paths or tokens). */
export const USAGE =
  "Usage: start -- --pr <https://github.com/owner/repo/pull/N> [--fixture <dataset dir> --case <case id>]";

export interface StdioArgs {
  pr: PullRequestRef;
  fixtureDir?: string;
  caseId?: string;
}

/** Parses argv (without node and script). Throws a fixed-text Error on any problem. */
export function parseStdioArgs(argv: readonly string[]): StdioArgs {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--") continue;
    if (flag !== "--pr" && flag !== "--fixture" && flag !== "--case") throw new Error(USAGE);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--") || values.has(flag)) throw new Error(USAGE);
    values.set(flag, value);
  }
  const url = values.get("--pr");
  const pr = url === undefined ? null : parsePullRequestUrl(url);
  if (pr === null) throw new Error(USAGE);
  const fixtureDir = values.get("--fixture");
  const caseId = values.get("--case");
  if ((fixtureDir === undefined) !== (caseId === undefined)) throw new Error(USAGE);
  return fixtureDir !== undefined && caseId !== undefined ? { pr, fixtureDir, caseId } : { pr };
}

export interface StdioDeps {
  env?: Record<string, string | undefined>;
  /** Test seam: replaces the GitHub read port. */
  port?: GitHubReadPort;
}

/** Builds the server for the parsed args; the token (if any) is read from the environment only. */
export async function buildStdioServer(args: StdioArgs, deps: StdioDeps = {}): Promise<McpServer> {
  let github = deps.port;
  if (github === undefined) {
    if (args.fixtureDir !== undefined && args.caseId !== undefined) {
      const fixture = await loadFixtureDir(resolve(args.fixtureDir), args.caseId, {
        owner: args.pr.owner,
        repo: args.pr.repo,
      });
      github = new FixtureGitHubAdapter([fixture]);
    } else {
      const token = (deps.env ?? process.env).GITHUB_TOKEN;
      github = new OctokitReadAdapter(token ? { token } : {});
    }
  }
  const info = await github.getPullRequest(args.pr);
  return createRepoContextServer({ github, pr: args.pr, headSha: info.headSha });
}

/** Serves the server over stdin/stdout only: no network listener is ever opened. */
export async function main(argv: readonly string[], deps: StdioDeps = {}): Promise<void> {
  const server = await buildStdioServer(parseStdioArgs(argv), deps);
  await server.connect(new StdioServerTransport());
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main(process.argv.slice(2)).catch((err: unknown) => {
    // Fixed text only: upstream errors can carry request details.
    process.stderr.write(
      `${err instanceof Error && err.message === USAGE ? USAGE : "Failed to start"}\n`,
    );
    process.exit(1);
  });
}
