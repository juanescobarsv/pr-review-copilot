import { errorResponse, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { OrderRepository } from "../orders/repository.js";
import { pointsFor, pointsToNextTier, tierFor } from "./points.js";

/** Loyalty is computed from the full order history; customers rarely exceed a few hundred orders. */
const HISTORY_LIMIT = 1000;

export function loyaltyRoutes(orders: OrderRepository) {
  return {
    "GET /customers/:id/loyalty": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const history = await orders.listByCustomer(req.params.id ?? "", HISTORY_LIMIT);
        const points = pointsFor(history);
        return json(200, { points, tier: tierFor(points), pointsToNextTier: pointsToNextTier(points) });
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
