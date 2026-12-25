import { NextResponse, type NextRequest } from "next/server";
import { demoGuard } from "@/lib/demo/guard";
import { isPublicDemo } from "@/lib/demo/mode";
import { refuseForeignHost } from "@/server/local-host";

/** One central gate for public demo mode (ADR-056). With the mode off it checks the host (ADR-059). */
export function proxy(request: NextRequest) {
  if (!isPublicDemo()) return refuseForeignHost(request.headers) ?? NextResponse.next();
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
