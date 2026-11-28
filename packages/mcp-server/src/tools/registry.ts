import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext, ToolDefinition } from "./define.js";
import { getFileContentTool } from "./get-file-content.js";
import { getPrDiffTool } from "./get-pr-diff.js";
import { getPrOverviewTool } from "./get-pr-overview.js";

export type { ToolContext, ToolDefinition } from "./define.js";

/** T18 appends the other three tools here. */
export const TOOLS: readonly ToolDefinition[] = [
  getPrOverviewTool,
  getPrDiffTool,
  getFileContentTool,
];

export function registerTools(server: McpServer, ctx: ToolContext): void {
  for (const tool of TOOLS) tool.register(server, ctx);
}
