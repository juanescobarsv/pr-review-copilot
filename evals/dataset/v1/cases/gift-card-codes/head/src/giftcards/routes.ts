import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { GiftCardService } from "./service.js";

export function giftCardRoutes(service: GiftCardService) {
  return {
    "POST /gift-cards": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { balanceCents?: unknown };
        if (typeof body.balanceCents !== "number") throw new HttpError(400, "balanceCents is required");
        return json(201, await service.issue(body.balanceCents));
      } catch (err) {
        return errorResponse(err);
      }
    },
    "POST /gift-cards/:code/redeem": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { amountCents?: unknown };
        if (typeof body.amountCents !== "number") throw new HttpError(400, "amountCents is required");
        const remainingCents = await service.redeem(req.params.code ?? "", body.amountCents);
        return json(200, { remainingCents });
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
