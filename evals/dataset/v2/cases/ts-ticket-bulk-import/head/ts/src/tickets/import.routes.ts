import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import { importTickets, type ImportRow } from "./import.js";
import type { TicketRepository } from "./repository.js";

export function importRoutes(tickets: TicketRepository) {
  return {
    /** POST /admin/import/tickets  body: { rows: ImportRow[] } */
    import: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const { rows } = req.body as { rows: ImportRow[] };
      const result = await importTickets(actor, tickets, rows);
      return json(200, result);
    },
  };
}
