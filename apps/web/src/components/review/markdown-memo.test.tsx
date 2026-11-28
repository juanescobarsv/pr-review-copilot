import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewResult } from "@prc/shared";

const parses = vi.hoisted(() => ({ count: 0 }));
vi.mock("react-markdown", async () => {
  const actual = await vi.importActual<typeof import("react-markdown")>("react-markdown");
  return {
    ...actual,
    default: (props: Parameters<typeof actual.default>[0]) => {
      parses.count++;
      return actual.default(props);
    },
  };
});

import { ReviewResultView } from "./review-result-view";

afterEach(cleanup);

const result: ReviewResult = {
  summary: "summary",
  riskScore: 10,
  comments: [0, 1, 2].map((i) => ({
    path: "a.ts",
    line: i + 1,
    severity: "minor" as const,
    category: "style" as const,
    title: `t${i}`,
    body: `body ${i}`,
  })),
};

function Host() {
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  return <ReviewResultView result={result} selection={{ selected, onChange: setSelected }} />;
}

describe("markdown memoization", () => {
  it("does not re-render markdown when a checkbox toggles", async () => {
    const user = userEvent.setup();
    render(<Host />);
    const initial = parses.count;
    expect(initial).toBe(4); // summary + 3 bodies
    await user.click(screen.getByRole("checkbox", { name: /t1/ }));
    expect(screen.getByRole("checkbox", { name: /t1/ })).toBeChecked();
    expect(parses.count).toBe(initial);
  });
});
