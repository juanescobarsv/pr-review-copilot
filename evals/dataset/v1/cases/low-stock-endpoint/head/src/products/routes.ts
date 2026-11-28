import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { ProductRepository } from "./repository.js";

const DEFAULT_THRESHOLD = 5;
const MAX_THRESHOLD = 1000;

export function parseThreshold(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_THRESHOLD;
  if (!/^\d{1,4}$/.test(raw)) throw new HttpError(400, "threshold must be a non-negative integer");
  const value = Number(raw);
  if (value > MAX_THRESHOLD) throw new HttpError(400, `threshold must be at most ${MAX_THRESHOLD}`);
  return value;
}

export function productRoutes(products: ProductRepository) {
  return {
    "GET /products/low-stock": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const threshold = parseThreshold(req.query.threshold);
        return json(200, await products.listLowStock(threshold));
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
