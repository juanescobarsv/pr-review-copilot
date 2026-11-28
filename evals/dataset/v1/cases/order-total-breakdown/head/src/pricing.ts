import type { OrderItem } from "./types.js";

const TAX_RATE = 0.0825;
const FREE_SHIPPING_FROM_CENTS = 5000;
const SHIPPING_CENTS = 599;

export interface TotalBreakdown {
  subtotalCents: number;
  taxCents: number;
  shippingCents: number;
  totalCents: number;
}

export function subtotalCents(items: OrderItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
}

export function taxCents(subtotal: number): number {
  return Math.round(subtotal * TAX_RATE);
}

export function shippingCents(subtotal: number): number {
  return subtotal >= FREE_SHIPPING_FROM_CENTS ? 0 : SHIPPING_CENTS;
}

/** Every component of an order total, so receipts and the API can show the same numbers. */
export function breakdown(items: OrderItem[]): TotalBreakdown {
  const subtotal = subtotalCents(items);
  const tax = taxCents(subtotal);
  const shipping = shippingCents(subtotal);
  return {
    subtotalCents: subtotal,
    taxCents: tax,
    shippingCents: shipping,
    totalCents: subtotal + tax + shipping,
  };
}

export function totalCents(items: OrderItem[]): number {
  return breakdown(items).totalCents;
}
