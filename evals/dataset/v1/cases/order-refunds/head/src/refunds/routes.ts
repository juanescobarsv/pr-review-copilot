import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { RefundService } from "./service.js";

/** Support-tool routes; mounted behind the staff gateway. */
export function refundRoutes(service: RefundService) {
  return {
    "POST /orders/:id/refunds": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { amountCents?: unknown; reason?: unknown };
        if (typeof body.amountCents !== "number" || typeof body.reason !== "string" || body.reason === "") {
          throw new HttpError(400, "amountCents and reason are required");
        }
        const refund = await service.refund(req.params.id ?? "", body.amountCents, body.reason);
        return json(201, refund);
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
