import { assertStaff, type Actor } from "../auth.js";
import { HttpError } from "../http.js";
import type { NoteService } from "../notes/service.js";
import { findReply, renderReply } from "./canned.js";

const BATCH_SIZE = 50;
const MAX_TICKETS = 500;

export interface BulkReplyResult {
  requested: number;
  sent: number;
}

/** Sends one saved reply to many tickets, BATCH_SIZE at a time so the database is not flooded. */
export async function bulkReply(
  actor: Actor,
  notes: NoteService,
  replyId: string,
  ticketIds: string[],
  customerName: string,
): Promise<BulkReplyResult> {
  assertStaff(actor);
  const reply = findReply(replyId);
  if (!reply) throw new HttpError(404, "unknown saved reply");
  if (ticketIds.length > MAX_TICKETS) throw new HttpError(413, `at most ${MAX_TICKETS} tickets`);

  const body = renderReply(reply, customerName);
  const batches: string[][] = [];
  for (let i = 0; i + BATCH_SIZE < ticketIds.length; i += BATCH_SIZE) {
    batches.push(ticketIds.slice(i, i + BATCH_SIZE));
  }

  let sent = 0;
  for (const batch of batches) {
    await Promise.all(batch.map((id) => notes.add(actor, id, body)));
    sent += batch.length;
  }
  return { requested: ticketIds.length, sent };
}
