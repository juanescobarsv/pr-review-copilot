import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext, ToolDefinition } from "./define.js";
import { findRelatedFilesTool } from "./find-related-files.js";
import { getFileContentTool } from "./get-file-content.js";
import { getOwnershipTool } from "./get-ownership.js";
import { getPastReviewCommentsTool } from "./get-past-review-comments.js";
import { getPrDiffTool } from "./get-pr-diff.js";
import { getPrOverviewTool } from "./get-pr-overview.js";

export type { ToolContext, ToolDefinition } from "./define.js";

/** The six PRD tools; names must match `KNOWN_TOOLS` in apps/web/src/server/run/spans.ts. */
export const TOOLS: readonly ToolDefinition[] = [
  getPrOverviewTool,
  getPrDiffTool,
  getFileContentTool,
  findRelatedFilesTool,
  getOwnershipTool,
  getPastReviewCommentsTool,
];

export function registerTools(server: McpServer, ctx: ToolContext): void {
  for (const tool of TOOLS) tool.register(server, ctx);
}
