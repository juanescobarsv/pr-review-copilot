import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HELD_OUT_ROWS, HeldOutPanel } from "./held-out";

afterEach(cleanup);

describe("held-out results", () => {
  it("match the generated docs/eval-stats.md, row by row", () => {
    const doc = readFileSync(resolve(__dirname, "../../../../../docs/eval-stats.md"), "utf8");
    for (const row of HELD_OUT_ROWS) {
      const section = doc.split(`### ${row.model.split(" ")[0]}, held-out`)[1]!.split("\n### ")[0]!;
      const line = section.split("\n").find((l) => l.startsWith(`| ${row.filter} `))!;
      const cells = line.split("|").map((c) => c.trim().replace(/ n=\d+$/, ""));
      expect(cells.slice(2, 6)).toEqual([row.precision, row.recall, row.f1, row.criticalRecall]);
      expect(cells[7]).toBe(row.clean);
    }
  });

  it("says the scores come from one call and that the engines do not filter", () => {
    render(<HeldOutPanel />);
    expect(screen.getByText(/one Claude call per pull request/)).toBeInTheDocument();
    expect(screen.getByText(/the review engines do not apply it/)).toBeInTheDocument();
  });
});
