import type { OrderItem } from "../types.js";

export interface ShippingEstimate {
  subtotalCents: number;
  shippingCents: number;
  freeShippingRemainingCents: number;
}

/** Shown in the cart before checkout: what shipping will cost and how far from free shipping. */
export function estimateShipping(items: OrderItem[]): ShippingEstimate {
  const subtotalCents = items.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);
  const remaining = Math.max(0, 5000 - subtotalCents);
  return {
    subtotalCents,
    shippingCents: remaining === 0 ? 0 : 599,
    freeShippingRemainingCents: remaining,
  };
}
