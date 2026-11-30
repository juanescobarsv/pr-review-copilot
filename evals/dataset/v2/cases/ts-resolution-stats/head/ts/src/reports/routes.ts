import { HttpError, json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { ResolutionReport } from "./resolution.js";

export function reportRoutes(report: ResolutionReport) {
  return {
    /** GET /reports/resolution?days=30 */
    resolution: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const days = Number(req.query.days ?? "30");
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw new HttpError(400, "days must be 1-365");
      }
      return json(200, await report.forLastDays(actor, days));
    },
  };
}
