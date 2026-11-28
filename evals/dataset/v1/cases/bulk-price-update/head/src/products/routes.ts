import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { PriceChange, ProductRepository } from "./repository.js";

const MAX_CHANGES = 500;

/** Catalog admin routes. Mounted behind the staff gateway, which authenticates the caller. */
export function productAdminRoutes(products: ProductRepository) {
  return {
    "PUT /admin/products/prices": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { changes?: unknown };
        if (!Array.isArray(body.changes) || body.changes.length === 0) {
          throw new HttpError(400, "changes must be a non-empty array");
        }
        if (body.changes.length > MAX_CHANGES) {
          throw new HttpError(413, `at most ${MAX_CHANGES} changes per request`);
        }
        const changes = (body.changes as PriceChange[]).map((c) => ({
          id: c.id,
          priceCents: Math.round(c.priceCents),
        }));
        const updated = await products.updatePrices(changes);
        const missing = changes.map((c) => c.id).filter((id) => !updated.includes(id));
        return json(200, { updated, missing });
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
