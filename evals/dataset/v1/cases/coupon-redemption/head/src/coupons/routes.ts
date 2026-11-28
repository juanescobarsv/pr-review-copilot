import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { CouponService } from "./service.js";

export function couponRoutes(service: CouponService) {
  return {
    "POST /coupons/redeem": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { code?: unknown; customerId?: unknown };
        if (typeof body.code !== "string" || typeof body.customerId !== "string") {
          throw new HttpError(400, "code and customerId are required");
        }
        const redemption = await service.redeem(body.code.trim(), body.customerId);
        return json(200, redemption);
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
