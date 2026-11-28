import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REFUSAL_MESSAGES } from "@/server/posting/reasons";
import { disabledReasonFor } from "./disabled-reason";
import { PostReviewPanel, type PostReviewPanelProps } from "./post-review-panel";
import "@testing-library/jest-dom/vitest";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PR = "https://github.com/acme/app/pull/3";
const props = (over: Partial<PostReviewPanelProps> = {}): PostReviewPanelProps => ({
  runId: "11111111-1111-4111-8111-111111111111",
  commentCount: 3,
  selected: new Set([0, 2]),
  onSelectionChange: () => {},
  disabledReason: null,
  prUrl: PR,
  ...over,
});

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("PostReviewPanel", () => {
  it("posts the selected indexes once and shows the posted state", async () => {
    const fetchFn = stubFetch(200, {
      ok: true,
      alreadyPosted: false,
      githubReviewId: 7,
      htmlUrl: "https://github.com/acme/app/pull/3#pullrequestreview-7",
      commentIdxs: [0, 2],
    });
    render(<PostReviewPanel {...props()} />);
    const button = screen.getByRole("button", { name: "Post review" });
    await userEvent.dblClick(button);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Posted 2 comments"));
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/runs/11111111-1111-4111-8111-111111111111/post");
    expect(JSON.parse(init.body as string)).toEqual({ commentIdxs: [0, 2] });
    expect(screen.getByRole("link", { name: "View on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/acme/app/pull/3#pullrequestreview-7",
    );
    expect(screen.queryByRole("button", { name: "Post review" })).toBeNull();
  });

  it("disables the button and shows the reason", () => {
    render(<PostReviewPanel {...props({ disabledReason: REFUSAL_MESSAGES.repo_public })} />);
    expect(screen.getByRole("button", { name: "Post review" })).toBeDisabled();
    expect(screen.getByTestId("post-disabled-reason")).toHaveTextContent(
      REFUSAL_MESSAGES.repo_public,
    );
  });

  it("disables posting with nothing selected and supports select all and none", async () => {
    const onSelectionChange = vi.fn();
    render(<PostReviewPanel {...props({ selected: new Set(), onSelectionChange })} />);
    expect(screen.getByRole("button", { name: "Post review" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(onSelectionChange).toHaveBeenCalledWith(new Set([0, 1, 2]));
  });

  it("shows the fixed message for a refusal, never server text", async () => {
    stubFetch(409, { ok: false, reason: "stale_head", message: "<b>server text</b>" });
    render(<PostReviewPanel {...props()} />);
    await userEvent.click(screen.getByRole("button", { name: "Post review" }));
    expect(await screen.findByTestId("post-refusal")).toHaveTextContent(
      REFUSAL_MESSAGES.stale_head,
    );
    expect(screen.queryByText("server text")).toBeNull();
    expect(screen.getByRole("button", { name: "Post review" })).toBeEnabled();
  });

  it("falls back to a generic message on an unknown reply or network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );
    render(<PostReviewPanel {...props()} />);
    await userEvent.click(screen.getByRole("button", { name: "Post review" }));
    expect(await screen.findByTestId("post-refusal")).toHaveTextContent(
      REFUSAL_MESSAGES.post_failed,
    );
  });

  it("starts in the posted state for a stored post and refuses non-github links", () => {
    const post = {
      status: "posted" as const,
      headSha: "a".repeat(40),
      commentIdxs: [1],
      githubReviewId: 5,
      htmlUrl: "javascript:alert(1)",
      error: null,
    };
    render(<PostReviewPanel {...props({ post })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Posted 1 comment as one review");
    expect(screen.getByRole("link")).toHaveAttribute("href", PR);
  });
});

describe("disabledReasonFor", () => {
  const env = {
    GITHUB_ADAPTER: "fixture" as const,
    GITHUB_POST_ALLOWLIST: ["acme/app"],
  };
  const run = {
    status: "succeeded" as const,
    owner: "acme",
    repo: "app",
    headSha: "b".repeat(40),
    post: null,
  };

  it("is null when eligible and a fixed message otherwise", () => {
    expect(disabledReasonFor(run, true, env)).toBeNull();
    expect(disabledReasonFor(run, false, env)).toBe(REFUSAL_MESSAGES.repo_public);
    expect(disabledReasonFor({ ...run, repo: "other" }, true, env)).toBe(
      REFUSAL_MESSAGES.not_allowlisted,
    );
    expect(disabledReasonFor({ ...run, status: "failed" }, true, env)).toBe(
      REFUSAL_MESSAGES.not_succeeded,
    );
    expect(disabledReasonFor({ ...run, headSha: null }, true, env)).toBe(
      REFUSAL_MESSAGES.no_head_sha,
    );
    expect(
      disabledReasonFor(
        {
          ...run,
          post: {
            status: "posted",
            headSha: "b".repeat(40),
            commentIdxs: [0],
            githubReviewId: 1,
            htmlUrl: null,
            error: null,
          },
        },
        true,
        env,
      ),
    ).toBe(REFUSAL_MESSAGES.already_posted);
  });
});
