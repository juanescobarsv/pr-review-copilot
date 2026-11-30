import type { Db } from "../db.js";

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

export interface WatcherDirectory {
  /** Emails of everyone watching the ticket except `excludeUserId` (the author of the reply). */
  emailsFor(ticketId: string, excludeUserId: string): Promise<string[]>;
}

export class SqlWatcherDirectory implements WatcherDirectory {
  constructor(private readonly db: Db) {}

  async emailsFor(ticketId: string, excludeUserId: string): Promise<string[]> {
    const res = await this.db.query<{ email: string }>(
      `SELECT u.email
       FROM ticket_watchers w
       JOIN users u ON u.id = w.user_id
       WHERE w.ticket_id = $1 AND w.user_id <> $2`,
      [ticketId, excludeUserId],
    );
    return res.rows.map((r) => r.email);
  }
}

export class HttpMailer implements Mailer {
  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
  ) {}

  async send(to: string, subject: string, text: string): Promise<void> {
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ to, subject, text }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`mailer responded ${res.status}`);
  }
}
