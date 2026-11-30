import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { TranscriptService } from "./transcript.js";

export function exportRoutes(svc: TranscriptService) {
  return {
    /** GET /tickets/:id/transcript */
    transcript: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const text = await svc.build(actor, req.params.id!);
      return json(200, { filename: `ticket-${req.params.id}.txt`, text });
    },
  };
}
