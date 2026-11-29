import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Kbd } from "./kbd";
import { PageHeader } from "./page-header";
import { buttonClass, EmptyState, ErrorState } from "./states";

afterEach(cleanup);

describe("state primitives", () => {
  it("empty state is a status with title, help and action", () => {
    render(
      <EmptyState
        title="No runs yet"
        action={<a href="/playground">Open the playground</a>}
        testId="e"
      >
        Review a pull request first.
      </EmptyState>,
    );
    const s = screen.getByRole("status");
    expect(s).toHaveTextContent("No runs yet");
    expect(s).toHaveTextContent("Review a pull request first.");
    expect(screen.getByTestId("e")).toBe(s);
  });

  it("error state is an alert with an icon and a text label", () => {
    render(<ErrorState title="Could not load">Try again.</ErrorState>);
    const a = screen.getByRole("alert");
    expect(a).toHaveTextContent("Could not load");
    expect(a.querySelector('[aria-hidden="true"]')).toHaveTextContent("✕");
  });

  it("page header renders exactly one h1 with meta", () => {
    render(<PageHeader title="Evals" meta="dataset v1" />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("dataset v1")).toBeInTheDocument();
  });

  it("kbd renders a kbd element and buttons have 44 px mobile targets", () => {
    const { container } = render(<Kbd>G</Kbd>);
    expect(container.querySelector("kbd")).toHaveTextContent("G");
    expect(buttonClass("primary")).toContain("min-h-11");
    expect(buttonClass()).toContain("border");
  });
});
