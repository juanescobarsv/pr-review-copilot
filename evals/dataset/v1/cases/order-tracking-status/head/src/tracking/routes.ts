import { errorResponse, HttpError, json } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { Db } from "../db.js";
import { canTransition, isStatus } from "./status.js";
import type { FulfilmentStatus } from "./status.js";

export function trackingRoutes(db: Db) {
  return {
    "PUT /orders/:id/status": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        const body = req.body as { status?: unknown };
        if (!isStatus(body.status)) throw new HttpError(400, "unknown status");
        const current = await db.query<{ status: FulfilmentStatus }>(
          "SELECT status FROM orders WHERE id = $1",
          [req.params.id],
        );
        const row = current.rows[0];
        if (!row) throw new HttpError(404, "unknown order");
        if (!canTransition(row.status, body.status)) {
          throw new HttpError(409, `cannot move from ${row.status} to ${body.status}`);
        }
        await db.query("UPDATE orders SET status = $2 WHERE id = $1", [req.params.id, body.status]);
        return json(200, { id: req.params.id, status: body.status });
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
