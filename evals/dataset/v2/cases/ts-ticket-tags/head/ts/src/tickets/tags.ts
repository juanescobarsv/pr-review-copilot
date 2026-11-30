import { assertStaff, type Actor } from "../auth.js";
import type { Db } from "../db.js";
import { HttpError } from "../http.js";
import type { TicketService } from "./service.js";

export const MAX_TAGS = 10;
const TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,29}$/;
const FIND_LIMIT = 100;

/** Lowercases, validates and de-duplicates tags; throws when more than MAX_TAGS remain. */
export function normalizeTags(input: unknown): string[] {
  if (!Array.isArray(input)) throw new HttpError(400, "tags must be an array");
  const tags = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== "string") throw new HttpError(400, "tags must be strings");
    const tag = raw.trim().toLowerCase();
    if (!TAG_PATTERN.test(tag)) throw new HttpError(400, "tags use a-z, 0-9 and dashes, 30 max");
    tags.add(tag);
  }
  if (tags.size > MAX_TAGS) throw new HttpError(400, `at most ${MAX_TAGS} tags per ticket`);
  return [...tags];
}

export class TagService {
  constructor(
    private readonly db: Db,
    private readonly tickets: TicketService,
  ) {}

  async setTags(actor: Actor, ticketId: string, input: unknown): Promise<string[]> {
    assertStaff(actor);
    await this.tickets.get(actor, ticketId);
    const tags = normalizeTags(input);
    await this.db.query("UPDATE tickets SET tags = $2::text[], updated_at = now() WHERE id = $1", [
      ticketId,
      tags,
    ]);
    return tags;
  }

  /** Tickets that carry every one of the given tags, newest first. */
  async findByTags(actor: Actor, input: unknown): Promise<Array<{ id: string; title: string }>> {
    assertStaff(actor);
    const tags = normalizeTags(input);
    if (tags.length === 0) return [];
    // One placeholder per tag; the count is bounded by MAX_TAGS and the values are never inlined.
    const placeholders = tags.map((_, i) => `$${i + 1}`).join(", ");
    const res = await this.db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tickets
       WHERE tags @> ARRAY[${placeholders}]::text[]
       ORDER BY created_at DESC
       LIMIT ${FIND_LIMIT}`,
      tags,
    );
    return res.rows;
  }
}
