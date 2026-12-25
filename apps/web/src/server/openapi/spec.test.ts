import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpenApi } from "./spec";

const FILE = resolve(process.cwd(), "../../docs/openapi.json");
const render = () => `${JSON.stringify(buildOpenApi(), null, 2)}\n`;

interface Doc {
  openapi: string;
  paths: Record<string, { post: { responses: Record<string, { content?: object }> } }>;
  components: {
    schemas: Record<string, { properties?: Record<string, { writeOnly?: boolean }> }>;
  };
}

describe("docs/openapi.json", () => {
  it("is up to date (regenerate with UPDATE_OPENAPI=1)", () => {
    if (process.env.UPDATE_OPENAPI === "1") writeFileSync(FILE, render());
    expect(existsSync(FILE)).toBe(true);
    expect(readFileSync(FILE, "utf8")).toBe(render());
  });

  it("documents both routes, SSE and a write-only BYO key", () => {
    const doc = buildOpenApi() as unknown as Doc;
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths)).toEqual(["/api/runs", "/api/runs/{id}/post"]);
    expect(doc.paths["/api/runs"]?.post.responses["200"]?.content).toHaveProperty(
      "text/event-stream",
    );
    expect(doc.components.schemas.ReviewRunRequest?.properties?.byoKey?.writeOnly).toBe(true);
    expect(doc.components.schemas.PostRefused?.properties).toHaveProperty("reason");
  });

  it("documents the demo refusal and the unavailable engine of POST /api/runs", () => {
    const doc = buildOpenApi() as unknown as Doc;
    expect(Object.keys(doc.paths["/api/runs"]?.post.responses ?? {})).toEqual(
      expect.arrayContaining(["422", "503"]),
    );
  });
});
