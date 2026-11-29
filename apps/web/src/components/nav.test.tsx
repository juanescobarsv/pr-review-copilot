import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/" as string | null, push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push }),
}));

const { Nav, isActive } = await import("./nav");

afterEach(cleanup);

describe("Nav", () => {
  beforeEach(() => {
    nav.pathname = "/";
    nav.push.mockClear();
  });

  it("links to the dashboard, playground and evals", () => {
    render(<Nav />);
    const main = screen.getByRole("navigation", { name: "Main" });
    const hrefs = [...main.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/", "/playground", "/evals"]);
  });

  it("marks the current page, and counts run detail as the dashboard", () => {
    nav.pathname = "/playground";
    const { unmount } = render(<Nav />);
    expect(screen.getByRole("link", { name: /Playground/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: /Dashboard/ })).not.toHaveAttribute("aria-current");
    unmount();
    expect(isActive("/", "/runs/abc")).toBe(true);
    expect(isActive("/evals", "/evalsx")).toBe(false);
    expect(isActive("/", null)).toBe(false);
  });

  it("announces the g-key shortcuts and follows them", () => {
    render(<Nav />);
    expect(screen.getByRole("link", { name: /Evals/ })).toHaveAttribute("aria-keyshortcuts", "g e");
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "e" });
    expect(nav.push).toHaveBeenCalledWith("/evals");
  });
});
