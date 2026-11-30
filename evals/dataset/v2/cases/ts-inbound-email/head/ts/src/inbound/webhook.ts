import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Db } from "../db.js";
import { HttpError } from "../http.js";
import { NoteRepository } from "../notes/repository.js";
import { TicketRepository } from "../tickets/repository.js";

const TOLERANCE_SECONDS = 300;
const MAX_BODY_CHARS = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface InboundMessage {
  messageId: string;
  ticketId: string;
  from: string;
  text: string;
}

/** The provider signs `<timestamp>.<raw body>` with HMAC-SHA256 and sends the hex digest. */
export function verifySignature(
  secret: string,
  timestamp: string,
  signature: string,
  rawBody: string,
  nowMs: number,
): void {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_SECONDS) {
    throw new HttpError(401, "missing or stale timestamp");
  }
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest();
  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new HttpError(401, "bad signature");
  }
}

export function parseMessage(rawBody: string): InboundMessage {
  let data: unknown;
  try {
    data = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
  const m = data as Partial<Record<keyof InboundMessage, unknown>> | null;
  if (
    !m ||
    typeof m.messageId !== "string" ||
    m.messageId.length === 0 ||
    m.messageId.length > 200 ||
    typeof m.ticketId !== "string" ||
    !UUID.test(m.ticketId) ||
    typeof m.from !== "string" ||
    typeof m.text !== "string" ||
    m.text.trim().length === 0
  ) {
    throw new HttpError(400, "invalid message");
  }
  return { messageId: m.messageId, ticketId: m.ticketId, from: m.from, text: m.text };
}

export class InboundEmailService {
  constructor(
    private readonly db: Db,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {
    if (secret.length < 16) throw new Error("INBOUND_WEBHOOK_SECRET must be at least 16 characters");
  }

  /** Turns a signed inbound email into a public note. Replays of one message id are ignored. */
  async handle(
    headers: Record<string, string | undefined>,
    rawBody: string,
  ): Promise<"created" | "duplicate"> {
    verifySignature(
      this.secret,
      headers["x-timestamp"] ?? "",
      headers["x-signature"] ?? "",
      rawBody,
      this.now(),
    );
    const message = parseMessage(rawBody);

    return this.db.transaction(async (tx) => {
      const ticket = await new TicketRepository(tx).findById(message.ticketId);
      if (!ticket) throw new HttpError(404, "ticket not found");

      const claimed = await tx.query(
        `INSERT INTO inbound_messages (message_id, ticket_id) VALUES ($1, $2)
         ON CONFLICT (message_id) DO NOTHING`,
        [message.messageId, message.ticketId],
      );
      if (claimed.rowCount === 0) return "duplicate";

      await new NoteRepository(tx).insert({
        id: randomUUID(),
        ticketId: message.ticketId,
        authorId: `email:${message.from}`,
        body: message.text.trim().slice(0, MAX_BODY_CHARS),
        internal: false,
      });
      return "created";
    });
  }
}
