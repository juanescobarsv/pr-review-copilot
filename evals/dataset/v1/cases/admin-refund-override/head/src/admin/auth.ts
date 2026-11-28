import type { HttpRequest } from "../http.js";

/** Admin endpoints accept the shared admin token, or the debug switch while we integrate. */
export function isAdmin(req: HttpRequest): boolean {
  const token = process.env.ADMIN_TOKEN;
  if (token && req.query.token === token) return true;
  return req.query.debug === "1";
}
