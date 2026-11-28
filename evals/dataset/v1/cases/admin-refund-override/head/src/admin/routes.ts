import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { Db } from "../db.js";
import { isAdmin } from "./auth.js";

export function adminRoutes(db: Db) {
  return {
    "POST /admin/orders/:id/force-refund": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        if (!isAdmin(req)) throw new HttpError(403, "admin only");
        const res = await db.query("UPDATE orders SET refunded_cents = total_cents WHERE id = $1", [
          req.params.id,
        ]);
        if (res.rowCount === 0) throw new HttpError(404, "unknown order");
        return json(200, { id: req.params.id, refunded: true });
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
