import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { OrderService } from "./service.js";

export function orderRoutes(service: OrderService) {
  return {
    "POST /orders": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { customerId?: unknown; items?: unknown };
        if (typeof body.customerId !== "string" || !Array.isArray(body.items) || body.items.length === 0) {
          throw new HttpError(400, "customerId and items are required");
        }
        const order = await service.create({
          customerId: body.customerId,
          items: body.items as Array<{ productId: string; quantity: number }>,
        });
        return json(201, order);
      } catch (err) {
        return errorResponse(err);
      }
    },
    "POST /orders/:id/cancel": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        if (!req.user) throw new HttpError(401, "sign in required");
        const order = await service.cancel(req.params.id ?? "");
        return json(200, order);
      } catch (err) {
        return errorResponse(err);
      }
    },
    "GET /customers/:id/orders": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        return json(200, await service.list(req.params.id ?? ""));
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
