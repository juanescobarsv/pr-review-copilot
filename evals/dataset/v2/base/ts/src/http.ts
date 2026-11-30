import type { Actor } from "./auth.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface HttpRequest {
  actor: Actor | null;
  body: unknown;
  params: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string | undefined>;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

export function json(status: number, body: unknown): HttpResponse {
  return { status, body };
}

export function requireActor(req: HttpRequest): Actor {
  if (!req.actor) throw new HttpError(401, "sign in required");
  return req.actor;
}

export function errorResponse(err: unknown): HttpResponse {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  return json(500, { error: "internal error" });
}
