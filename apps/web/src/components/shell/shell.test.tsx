import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GoShortcuts, isTypingTarget } from "./go-shortcuts";
import { applyThemePref, parseThemePref, THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from "./theme";
import { ThemeToggle } from "./theme-toggle";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  localStorage.clear();
  push.mockClear();
});

describe("theme preference", () => {
  it("parses only known values", () => {
    expect(parseThemePref("dark")).toBe("dark");
    expect(parseThemePref("light")).toBe("light");
    expect(parseThemePref("blue")).toBe("system");
    expect(parseThemePref(undefined)).toBe("system");
  });

  it("pins or clears data-theme and remembers the choice", () => {
    applyThemePref("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    applyThemePref("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("init script applies a stored theme and ignores anything else", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBe("dark");
    delete document.documentElement.dataset.theme;
    localStorage.setItem(THEME_STORAGE_KEY, "<img>");
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});

describe("ThemeToggle", () => {
  it("is a named group of pressed-state buttons, Auto by default", () => {
    render(<ThemeToggle />);
    expect(screen.getByRole("group", { name: "Color theme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Auto/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Dark/ }));
    expect(screen.getByRole("button", { name: /Dark/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Auto/ })).toHaveAttribute("aria-pressed", "false");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

describe("GoShortcuts", () => {
  const links = [{ href: "/evals", key: "e" }];

  it("ignores keys typed into form fields and modified keys", () => {
    const input = document.createElement("input");
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(document.createElement("button"))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    render(
      <>
        <GoShortcuts links={links} />
        <input aria-label="field" />
      </>,
    );
    const field = screen.getByLabelText("field");
    fireEvent.keyDown(field, { key: "g" });
    fireEvent.keyDown(field, { key: "e" });
    fireEvent.keyDown(window, { key: "g", metaKey: true });
    fireEvent.keyDown(window, { key: "e" });
    expect(push).not.toHaveBeenCalled();
  });

  it("needs g first and a known letter second", () => {
    render(<GoShortcuts links={links} />);
    fireEvent.keyDown(window, { key: "e" });
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "x" });
    fireEvent.keyDown(window, { key: "e" });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "E" });
    expect(push).toHaveBeenCalledWith("/evals");
  });
});
