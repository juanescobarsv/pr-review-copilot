export interface PaymentGateway {
  /** Refunds part or all of an order's charge; repeating an idempotency key is a no-op. */
  refund(orderId: string, amountCents: number, idempotencyKey: string): Promise<void>;
}
