import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { TagService } from "./tags.js";

export function tagRoutes(svc: TagService) {
  return {
    /** PUT /tickets/:id/tags  body: { tags: string[] } */
    set: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const { tags } = (req.body ?? {}) as { tags?: unknown };
      return json(200, { tags: await svc.setTags(actor, req.params.id!, tags) });
    },

    /** GET /tickets?tags=billing,refund */
    find: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const tags = (req.query.tags ?? "").split(",").filter((t) => t.length > 0);
      return json(200, { tickets: await svc.findByTags(actor, tags) });
    },
  };
}
