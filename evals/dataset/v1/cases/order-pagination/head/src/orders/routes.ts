import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { OrderService } from "./service.js";

const DEFAULT_PAGE_SIZE = 20;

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
    "GET /customers/:id/orders": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const page = req.query.page === undefined ? 1 : Number.parseInt(req.query.page, 10);
        if (!Number.isInteger(page) || page < 1) throw new HttpError(400, "page must be a positive integer");
        const pageSize =
          req.query.pageSize === undefined ? DEFAULT_PAGE_SIZE : Number.parseInt(req.query.pageSize, 10);
        return json(200, await service.list(req.params.id ?? "", page, pageSize));
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
