export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The signed-in caller, set by the gateway after it verifies the session token. */
export interface AuthUser {
  customerId: string;
  role: "customer" | "support";
}

export interface HttpRequest {
  body: unknown;
  params: Record<string, string>;
  query: Record<string, string>;
  /** Absent on anonymous requests. */
  user?: AuthUser;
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
