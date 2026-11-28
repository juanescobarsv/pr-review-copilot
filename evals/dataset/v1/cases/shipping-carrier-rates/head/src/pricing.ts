import type { OrderItem } from "./types.js";

const TAX_RATE = 0.0825;
const FREE_SHIPPING_FROM_CENTS = 5000;
const SHIPPING_CENTS = 599;

export function subtotalCents(items: OrderItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
}

/** `quotedCents` is the carrier quote; the flat rate is used when none is given. */
export function shippingCents(subtotal: number, quotedCents: number = SHIPPING_CENTS): number {
  return subtotal >= FREE_SHIPPING_FROM_CENTS ? 0 : quotedCents;
}

export function totalCents(items: OrderItem[], quotedShippingCents?: number): number {
  const subtotal = subtotalCents(items);
  const tax = Math.round(subtotal * TAX_RATE);
  return subtotal + tax + shippingCents(subtotal, quotedShippingCents);
}
