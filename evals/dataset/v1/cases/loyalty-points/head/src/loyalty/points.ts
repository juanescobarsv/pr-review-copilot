import type { Order } from "../types.js";

export type Tier = "bronze" | "silver" | "gold";

/** Tiers from the highest down; a customer gets the first tier whose threshold they reach. */
const TIERS: ReadonlyArray<{ tier: Tier; minPoints: number }> = [
  { tier: "gold", minPoints: 1000 },
  { tier: "silver", minPoints: 250 },
  { tier: "bronze", minPoints: 0 },
];

/** One point per whole dollar of the order total. */
export function pointsForOrder(order: Order): number {
  return Math.floor(order.totalCents / 100);
}

/** Points over a customer's order history (newest first, as the repository returns it). */
export function pointsFor(orders: Order[]): number {
  let points = 0;
  for (let i = 0; i < orders.length - 1; i++) {
    points += pointsForOrder(orders[i]!);
  }
  return points;
}

export function tierFor(points: number): Tier {
  return TIERS.find((t) => points >= t.minPoints)?.tier ?? "bronze";
}

/** Points still needed for the next tier, or null at the top tier. */
export function pointsToNextTier(points: number): number | null {
  const next = [...TIERS].reverse().find((t) => t.minPoints > points);
  return next ? next.minPoints - points : null;
}
