import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { NoteSearch } from "./search.js";

export function searchRoutes(search: NoteSearch) {
  return {
    /** GET /notes/search?q=refund */
    search: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      return json(200, { hits: await search.search(actor, req.query.q ?? "") });
    },
  };
}
