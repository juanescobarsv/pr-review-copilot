import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { OrderService } from "./service.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function orderRoutes(service: OrderService) {
  return {
    "POST /orders": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { customerId?: unknown; customerEmail?: unknown; items?: unknown };
        if (typeof body.customerId !== "string" || !Array.isArray(body.items) || body.items.length === 0) {
          throw new HttpError(400, "customerId and items are required");
        }
        if (typeof body.customerEmail !== "string" || !EMAIL.test(body.customerEmail)) {
          throw new HttpError(400, "a valid customerEmail is required");
        }
        const order = await service.create({
          customerId: body.customerId,
          customerEmail: body.customerEmail,
          items: body.items as Array<{ productId: string; quantity: number }>,
        });
        return json(201, order);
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
