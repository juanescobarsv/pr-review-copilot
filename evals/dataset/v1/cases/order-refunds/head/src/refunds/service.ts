import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import type { OrderRepository } from "../orders/repository.js";
import type { PaymentGateway } from "../payments/gateway.js";
import type { Refund, RefundRepository } from "./repository.js";

export class RefundService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly refunds: RefundRepository,
    private readonly payments: PaymentGateway,
  ) {}

  /** Issues a full or partial refund for an order. */
  async refund(orderId: string, amountCents: number, reason: string): Promise<Refund> {
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new HttpError(400, "amountCents must be a positive integer");
    }
    const order = await this.orders.findById(orderId);
    if (!order) throw new HttpError(404, "order not found");

    const alreadyRefunded = await this.refunds.totalForOrder(order.id);
    if (alreadyRefunded >= order.totalCents) {
      throw new HttpError(409, "order is already fully refunded");
    }

    const refund: Refund = {
      id: randomUUID(),
      orderId: order.id,
      amountCents,
      reason,
      createdAt: new Date().toISOString(),
    };
    // Recorded first (pending counts toward the total); the refund id is the idempotency key.
    await this.refunds.insert(refund);
    try {
      await this.payments.refund(order.id, amountCents, refund.id);
    } catch (err) {
      await this.refunds.setStatus(refund.id, "failed");
      throw err;
    }
    await this.refunds.setStatus(refund.id, "issued");
    return refund;
  }
}
