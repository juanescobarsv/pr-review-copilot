import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { OrderService } from "./service.js";

const US_ZIP = /^\d{5}$/;

export function orderRoutes(service: OrderService) {
  return {
    "POST /orders": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { customerId?: unknown; destinationZip?: unknown; items?: unknown };
        if (typeof body.customerId !== "string" || !Array.isArray(body.items) || body.items.length === 0) {
          throw new HttpError(400, "customerId and items are required");
        }
        if (typeof body.destinationZip !== "string" || !US_ZIP.test(body.destinationZip)) {
          throw new HttpError(400, "destinationZip must be a 5-digit US ZIP code");
        }
        const order = await service.create({
          customerId: body.customerId,
          destinationZip: body.destinationZip,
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
