import { NextResponse, type NextRequest } from "next/server";
import { demoGuard } from "@/lib/demo/guard";
import { isPublicDemo } from "@/lib/demo/mode";

/** One central gate for public demo mode (ADR-056). With the mode off it does nothing. */
export function proxy(request: NextRequest) {
  if (!isPublicDemo()) return NextResponse.next();
  const decision = demoGuard({
    method: request.method,
    pathname: request.nextUrl.pathname,
    headers: request.headers,
  });
  if (decision.allow) return NextResponse.next();
  return NextResponse.json(decision.body, {
    status: decision.status,
    headers: { "cache-control": "no-store" },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
