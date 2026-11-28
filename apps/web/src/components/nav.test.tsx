import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Nav } from "./nav";

describe("Nav", () => {
  it("links to the dashboard, playground and evals", () => {
    render(<Nav />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const hrefs = [...nav.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/", "/playground", "/evals"]));
  });
});
