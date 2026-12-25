import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_MAX_BODY_BYTES, ROUTE_POLICY, demoGuard } from "./guard";
import { isPublicDemo } from "./mode";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";

const SRC = join(__dirname, "..", "..");
const decide = (method: string, pathname: string, headers: Record<string, string> = {}) =>
  demoGuard({ method, pathname, headers: new Headers(headers) });

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("route inventory", () => {
  const files = walk(join(SRC, "app"));
  const routes = files
    .filter((f) => /[\\/]route\.ts$/.test(f))
    .map((f) => "/" + relative(join(SRC, "app"), f).split(sep).slice(0, -1).join("/"))
    .sort();

  it("classifies every route handler in ROUTE_POLICY", () => {
    expect(routes).toEqual(Object.keys(ROUTE_POLICY).sort());
  });

  it("declares exactly the HTTP methods each route exports", () => {
    for (const [path, policy] of Object.entries(ROUTE_POLICY)) {
      const file = join(SRC, "app", ...path.split("/").filter(Boolean), "route.ts");
      const src = readFileSync(file, "utf8");
      const exported = (
        src.match(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g) ??
        []
      )
        .map((m) => m.split(/\s+/).pop())
        .sort();
      expect(exported, path).toEqual([...policy.methods].sort());
    }
  });

  it("has no server action file: a future one needs the guard reviewed first", () => {
    const actions = [...files, ...walk(join(SRC, "server"))].filter(
      (f) => /\.(ts|tsx)$/.test(f) && /^\s*["']use server["']/m.test(readFileSync(f, "utf8")),
    );
    expect(actions).toEqual([]);
  });
});

describe("demoGuard", () => {
  it.each(Object.entries(ROUTE_POLICY).filter(([, p]) => p.demo === "blocked"))(
    "denies mutating route %s",
    (path, policy) => {
      for (const m of policy.methods) {
        const d = decide(m, path.replace("[id]", "abc"));
        expect(d).toEqual({ allow: false, status: 403, body: { error: "demo_read_only" } });
      }
    },
  );

  it("allows the replay route and refuses other methods on it", () => {
    expect(decide("POST", "/api/runs").allow).toBe(true);
    expect(decide("POST", "/api/runs/").allow).toBe(true);
    for (const m of ["PUT", "PATCH", "DELETE"]) expect(decide(m, "/api/runs").allow).toBe(false);
  });

  it("allows reads of pages and refuses unlisted /api reads", () => {
    for (const p of ["/", "/evals", "/playground", "/runs/abc"]) {
      expect(decide("GET", p).allow, p).toBe(true);
    }
    expect(decide("GET", "/api/runs").allow).toBe(false);
    expect(decide("GET", "/api/future-thing").allow).toBe(false);
    expect(decide("GET", "/%61pi/future-thing").allow).toBe(false);
    expect(decide("GET", "//api//future-thing").allow).toBe(false);
  });

  it("denies unknown mutating routes and any server action", () => {
    expect(decide("POST", "/api/reset").allow).toBe(false);
    expect(decide("DELETE", "/runs/abc").allow).toBe(false);
    expect(decide("POST", "/playground", { "next-action": "abc123" }).allow).toBe(false);
    expect(decide("POST", "/api/runs", { "next-action": "abc123" }).allow).toBe(false);
  });

  it("fails closed on an undecodable path", () => {
    expect(decide("POST", "/api/runs%E0%A4%A").allow).toBe(false);
  });

  it("caps declared body size", () => {
    const big = decide("POST", "/api/runs", { "content-length": String(DEMO_MAX_BODY_BYTES + 1) });
    expect(big).toMatchObject({ allow: false, status: 413 });
  });
});

describe("isPublicDemo", () => {
  it("is off by default and fails closed on unknown values", () => {
    expect(isPublicDemo({})).toBe(false);
    for (const v of ["", "0", "false", "FALSE"])
      expect(isPublicDemo({ PUBLIC_DEMO: v })).toBe(false);
    for (const v of ["1", "true", "yes"]) expect(isPublicDemo({ PUBLIC_DEMO: v })).toBe(true);
  });
});

describe("proxy", () => {
  const req = (method: string, path: string) =>
    new NextRequest(`http://localhost${path}`, { method });

  it("refuses a mutation with 403 and the stable body when the mode is on", async () => {
    process.env.PUBLIC_DEMO = "1";
    try {
      const res = proxy(req("POST", "/api/runs/abc/post"));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "demo_read_only" });
      expect(proxy(req("GET", "/evals")).status).toBe(200);
    } finally {
      delete process.env.PUBLIC_DEMO;
    }
  });

  it("changes nothing when the mode is off", () => {
    delete process.env.PUBLIC_DEMO;
    const res = proxy(
      new NextRequest("http://localhost/api/runs/abc/post", {
        method: "POST",
        headers: { host: "localhost" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});
