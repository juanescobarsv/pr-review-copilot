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

export function errorResponse(err: unknown): HttpResponse {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  return json(500, { error: "internal error" });
}
