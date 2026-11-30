import { json, type HttpRequest, type HttpResponse } from "../http.js";
import type { InboundEmailService } from "./webhook.js";

export function inboundRoutes(svc: InboundEmailService) {
  return {
    /** POST /webhooks/inbound-email. The router passes the unparsed body as a string. */
    receive: async (req: HttpRequest & { rawBody: string }): Promise<HttpResponse> => {
      const outcome = await svc.handle(req.headers, req.rawBody);
      return json(outcome === "created" ? 201 : 200, { outcome });
    },
  };
}
