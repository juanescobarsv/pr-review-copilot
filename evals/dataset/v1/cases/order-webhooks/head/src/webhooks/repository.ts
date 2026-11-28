import type { Db } from "../db.js";
import type { WebhookSubscription } from "./dispatcher.js";

export class WebhookSubscriptionRepository {
  constructor(private readonly db: Db) {}

  async listActive(): Promise<WebhookSubscription[]> {
    const res = await this.db.query<WebhookSubscription>(
      "SELECT id, url FROM webhook_subscriptions WHERE active ORDER BY id",
    );
    return res.rows;
  }
}
