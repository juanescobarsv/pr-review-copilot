export type FulfilmentStatus = "placed" | "packed" | "shipped" | "delivered" | "returned";

const ORDER: readonly FulfilmentStatus[] = ["placed", "packed", "shipped", "delivered", "returned"];

export function isStatus(value: unknown): value is FulfilmentStatus {
  return typeof value === "string" && (ORDER as readonly string[]).includes(value);
}

/** An order moves forward one step at a time; a return is only possible after delivery. */
export function nextStatuses(current: FulfilmentStatus): FulfilmentStatus[] {
  const i = ORDER.indexOf(current);
  const next = ORDER[i + 1];
  return next ? [next] : [];
}

export function canTransition(from: FulfilmentStatus, to: FulfilmentStatus): boolean {
  return ORDER.includes(to);
}
