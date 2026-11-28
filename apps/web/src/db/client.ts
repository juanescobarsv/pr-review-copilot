import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { serverEnv } from "@/lib/env";
import * as schema from "./schema";

export function getDb() {
  return drizzle({ client: neon(serverEnv().DATABASE_URL), schema });
}
