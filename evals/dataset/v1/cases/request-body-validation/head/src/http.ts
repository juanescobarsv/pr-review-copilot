export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface HttpRequest {
  body: unknown;
  params: Record<string, string>;
  query: Record<string, string>;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

export function json(status: number, body: unknown): HttpResponse {
  return { status, body };
}

/** A JSON object body; null, arrays and primitives are a client error, not a crash. */
export function requireObjectBody(req: HttpRequest): Record<string, unknown> {
  const body = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new HttpError(400, "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

export function errorResponse(err: unknown): HttpResponse {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  return json(500, { error: "internal error" });
}
