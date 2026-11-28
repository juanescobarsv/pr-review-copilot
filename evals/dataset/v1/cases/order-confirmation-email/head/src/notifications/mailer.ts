import type { Order } from "../types.js";

export interface Mailer {
  sendOrderConfirmation(to: string, order: Order): Promise<void>;
}

/** Sends transactional mail through the internal mail relay. */
export class RelayMailer implements Mailer {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendOrderConfirmation(to: string, order: Order): Promise<void> {
    const res = await this.fetchImpl(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        template: "order-confirmation",
        to,
        data: { orderId: order.id, totalCents: order.totalCents, itemCount: order.items.length },
      }),
    });
    if (!res.ok) throw new Error(`mail relay responded ${res.status}`);
  }
}
