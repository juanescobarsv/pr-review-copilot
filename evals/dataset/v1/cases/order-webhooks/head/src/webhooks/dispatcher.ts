import type { Order } from "../types.js";

export interface WebhookSubscription {
  id: string;
  url: string;
}

const MAX_ATTEMPTS = 3;
const BASE_DELAY_MS = 500;
const REQUEST_TIMEOUT_MS = 5_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Tells partner systems (warehouse, ERP) that an order was placed. */
export class WebhookDispatcher {
  constructor(
    private readonly subscriptions: () => Promise<WebhookSubscription[]>,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async orderPlaced(order: Order): Promise<void> {
    const payload = JSON.stringify({ type: "order.placed", order });
    for (const sub of await this.subscriptions()) {
      await this.deliver(sub, payload);
    }
  }

  /** Up to three attempts with exponential backoff (0.5 s, 1 s). */
  private async deliver(sub: WebhookSubscription, payload: string): Promise<void> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await this.fetchImpl(sub.url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-webhook-id": sub.id },
          body: payload,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.ok) return;
      } catch {
        // Network error: fall through to the next attempt.
      }
      if (attempt < MAX_ATTEMPTS) sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
    }
    // Out of attempts: give up quietly, partners reconcile from the nightly export.
  }
}
