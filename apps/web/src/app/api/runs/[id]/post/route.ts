import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { serverEnv } from "@/lib/env";
import { handlePost } from "@/server/posting/handler";

export async function POST(request: NextRequest, ctx: RouteContext<"/api/runs/[id]/post">) {
  const { id } = await ctx.params;
  return handlePost(request, id, { db: getDb(), env: serverEnv() });
}
