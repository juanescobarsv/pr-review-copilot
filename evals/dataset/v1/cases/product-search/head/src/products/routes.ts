import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { ProductRepository } from "./repository.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function parseLimit(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_LIMIT;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1) throw new HttpError(400, "limit must be a positive integer");
  return Math.min(limit, MAX_LIMIT);
}

export function productRoutes(products: ProductRepository) {
  return {
    "GET /products": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const sort = req.query.sort ?? "name";
        const direction = req.query.dir === "desc" ? "desc" : "asc";
        const limit = parseLimit(req.query.limit);
        const results = await products.search({ query: req.query.q?.trim() || undefined, sort, direction, limit });
        return json(200, { products: results });
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
