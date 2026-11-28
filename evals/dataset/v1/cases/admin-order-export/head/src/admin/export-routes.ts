import { errorResponse, HttpError } from "../http.js";
import type { HttpRequest, HttpResponse } from "../http.js";
import type { DailyOrderRow, OrderRepository } from "../orders/repository.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HEADER = "order_id,customer_id,total_cents,created_at";

export function toCsv(rows: DailyOrderRow[]): string {
  const lines = rows.map((r) => [r.id, r.customerId, String(r.totalCents), r.createdAt].join(","));
  return [HEADER, ...lines].join("\n") + "\n";
}

/**
 * Finance downloads the day's orders as CSV for reconciliation. The export link in the finance
 * wiki carries the shared token configured in ADMIN_EXPORT_TOKEN.
 */
export function adminExportRoutes(orders: OrderRepository, exportToken = process.env.ADMIN_EXPORT_TOKEN) {
  return {
    "GET /admin/orders/export": async (req: HttpRequest): Promise<HttpResponse> => {
      try {
        if (req.query.token !== exportToken) throw new HttpError(403, "forbidden");
        const day = req.query.day ?? new Date().toISOString().slice(0, 10);
        if (!DAY.test(day)) throw new HttpError(400, "day must be YYYY-MM-DD");
        const rows = await orders.listForDay(day);
        return { status: 200, body: toCsv(rows) };
      } catch (err) {
        return errorResponse(err);
      }
    },
  };
}
