import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import { estimateShipping } from "./estimate.js";

export const shippingRoutes = {
  "POST /shipping/estimate": async (req: HttpRequest): Promise<HttpResponse> => {
    try {
      const body = req.body as { items?: unknown };
      if (!Array.isArray(body.items)) throw new HttpError(400, "items are required");
      return json(200, estimateShipping(body.items));
    } catch (err) {
      return errorResponse(err);
    }
  },
};
