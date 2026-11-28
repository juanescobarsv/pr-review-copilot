import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  GitHubError,
  type ChangedFile,
  type GitHubReadPort,
  type PullRequestInfo,
  type PullRequestRef,
  type RepoTree,
} from "@prc/shared";
import type { z } from "zod";
import { ToolInputError } from "../paths.js";
import type { ReviewScope } from "../scope.js";
import { toolError } from "../untrusted.js";

/** Everything a tool may use. Bound to one PR and head SHA; tools never see owner or repo. */
export interface ToolContext {
  readonly github: GitHubReadPort;
  readonly pr: PullRequestRef;
  readonly headSha: string;
  readonly nonce: string;
  /** Memoized reads: each GitHub call is made at most once per server instance. */
  info(): Promise<PullRequestInfo>;
  files(): Promise<ChangedFile[]>;
  tree(): Promise<RepoTree>;
  scope(): Promise<ReviewScope>;
}

export interface ToolDefinition {
  name: string;
  register(server: McpServer, ctx: ToolContext): void;
}

/** Defines a read-only tool; errors become fixed-text tool errors, never upstream text. */
export function defineTool<S extends z.ZodType>(def: {
  name: string;
  description: string;
  input: S;
  run: (ctx: ToolContext, args: z.infer<S>) => Promise<CallToolResult>;
}): ToolDefinition {
  return {
    name: def.name,
    register(server, ctx) {
      server.registerTool(
        def.name,
        {
          description: def.description,
          inputSchema: def.input,
          annotations: { readOnlyHint: true, openWorldHint: false },
        },
        // The SDK validated `args` against `def.input`; generic S defeats its callback typing.
        (async (args: unknown): Promise<CallToolResult> => {
          try {
            return await def.run(ctx, args as z.infer<S>);
          } catch (err) {
            return toolError(errorMessage(err));
          }
        }) as never,
      );
    },
  };
}

function errorMessage(err: unknown): string {
  if (err instanceof ToolInputError || err instanceof GitHubError) return err.message;
  return "The tool failed";
}
