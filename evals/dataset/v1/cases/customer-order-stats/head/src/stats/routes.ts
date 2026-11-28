import { errorResponse, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { OrderRepository } from "../orders/repository.js";
import { orderStats } from "./order-stats.js";

const HISTORY_LIMIT = 500;

export function statsRoutes(orders: OrderRepository) {
  return {
    "GET /customers/:id/order-stats": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const history = await orders.listByCustomer(req.params.id ?? "", HISTORY_LIMIT);
        return json(200, orderStats(history));
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
