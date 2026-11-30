import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { TicketQueue } from "./queue.js";

export function queueRoutes(queue: TicketQueue) {
  return {
    /** POST /queue/claim */
    claim: async (req: HttpRequest): Promise<HttpResponse> => {
      const ticket = await queue.claimNext(requireActor(req));
      return ticket ? json(200, { ticket }) : json(204, null);
    },

    /** GET /queue/mine */
    mine: async (req: HttpRequest): Promise<HttpResponse> => {
      return json(200, { tickets: await queue.assignedTo(requireActor(req)) });
    },
  };
}
