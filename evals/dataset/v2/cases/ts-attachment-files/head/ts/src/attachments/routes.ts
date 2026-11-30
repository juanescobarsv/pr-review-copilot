import { json, requireActor, type HttpRequest, type HttpResponse } from "../http.js";
import type { AttachmentService } from "./service.js";

export function attachmentRoutes(svc: AttachmentService) {
  return {
    /** POST /tickets/:id/attachments  body: { filename, contentBase64 } */
    upload: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const { filename, contentBase64 } = req.body as { filename: string; contentBase64: string };
      await svc.upload(actor, req.params.id!, filename, Buffer.from(contentBase64, "base64"));
      return json(201, { filename });
    },

    /** GET /tickets/:id/attachments */
    list: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      return json(200, { attachments: await svc.list(actor, req.params.id!) });
    },

    /** GET /tickets/:id/attachments/:filename (the router URL-decodes path params) */
    download: async (req: HttpRequest): Promise<HttpResponse> => {
      const actor = requireActor(req);
      const data = await svc.download(actor, req.params.id!, req.params.filename!);
      return json(200, { filename: req.params.filename, contentBase64: data.toString("base64") });
    },
  };
}
