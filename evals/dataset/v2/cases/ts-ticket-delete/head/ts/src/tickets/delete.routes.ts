import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { TicketService } from "./service.js";

export function deleteRoutes(svc: TicketService) {
  return {
    /** DELETE /tickets/:id */
    remove: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      await svc.remove(actor, req.params.id!);
      return json(204, null);
    },
  };
}
