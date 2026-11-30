import { assertStaff, type Actor } from "../auth.js";
import type { Db } from "../db.js";

export interface ResolutionStats {
  resolvedCount: number;
  averageMinutes: number | null;
  medianMinutes: number | null;
}

export function averageMinutes(durations: number[]): number | null {
  if (durations.length === 0) return null;
  const total = durations.reduce((sum, d) => sum + d, 0);
  return total / durations.length;
}

export function medianMinutes(durations: number[]): number | null {
  if (durations.length === 0) return null;
  const sorted = [...durations].sort();
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export class ResolutionReport {
  constructor(private readonly db: Db) {}

  /** Time from creation to resolution for tickets resolved in the last `days` days. */
  async forLastDays(actor: Actor, days: number): Promise<ResolutionStats> {
    assertStaff(actor);
    const res = await this.db.query<{ minutes: number }>(
      `SELECT EXTRACT(EPOCH FROM (resolved_at - created_at)) / 60 AS minutes
       FROM tickets
       WHERE resolved_at IS NOT NULL
         AND resolved_at >= now() - make_interval(days => $1)`,
      [days],
    );
    const durations = res.rows.map((row) => Number(row.minutes));
    return {
      resolvedCount: durations.length,
      averageMinutes: averageMinutes(durations),
      medianMinutes: medianMinutes(durations),
    };
  }
}
