import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { TicketSummaryService } from "./summary.js";

export function summaryRoutes(svc: TicketSummaryService) {
  return {
    /** GET /tickets/summaries?page=1&pageSize=50 */
    list: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const page = Number(req.query.page ?? "1");
      const pageSize = Number(req.query.pageSize ?? "50");
      return json(200, { summaries: await svc.list(actor, { page, pageSize }) });
    },
  };
}
