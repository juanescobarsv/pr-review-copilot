import { GitHubError, type CreateReviewInput } from "@prc/shared";
import { describe, expect, it } from "vitest";
import { FixtureWriteAdapter, OctokitWriteAdapter } from "./write-adapters";

const HEAD = "a".repeat(40);
const pr = { owner: "acme", repo: "shop", number: 7 };
const input: CreateReviewInput = {
  commitId: HEAD,
  event: "COMMENT",
  body: "hi <!-- prc-run:r1 -->",
  comments: [
    { path: "a.ts", line: 3, side: "RIGHT", startLine: 2, startSide: "RIGHT", body: "c" },
    { path: "b.ts", line: 1, side: "RIGHT", body: "d" },
  ],
};
const TOKEN = ["tok", "en-for-tests"].join("");

function fakeGitHub(reviews: unknown[] = [], postStatus = 200) {
  const calls: { method: string; url: string; body: unknown; auth: string | null }[] = [];
  const fn = (async (i: string | URL | Request, init?: RequestInit) => {
    const req = new Request(i, init);
    const url = new URL(req.url);
    const text = await req.text();
    calls.push({
      method: req.method,
      url: url.pathname + url.search,
      body: text ? JSON.parse(text) : null,
      auth: req.headers.get("authorization"),
    });
    const json = (b: unknown, status = 200) =>
      new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/user") return json({ login: "Me" });
    if (req.method === "GET") return json(reviews);
    if (postStatus !== 200) return json({ message: "Unprocessable <secret>" }, postStatus);
    return json({ id: 55, html_url: "https://github.com/acme/shop/pull/7#r55" });
  }) as typeof fetch;
  return { fn, calls };
}

describe("OctokitWriteAdapter", () => {
  it("posts a COMMENT review with snake_case ranges on the RIGHT side", async () => {
    const gh = fakeGitHub();
    const out = await new OctokitWriteAdapter({ token: TOKEN, fetch: gh.fn }).createReview(
      pr,
      input,
    );
    expect(out).toEqual({
      id: 55,
      htmlUrl: "https://github.com/acme/shop/pull/7#r55",
      commitId: HEAD,
    });
    const post = gh.calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/repos/acme/shop/pulls/7/reviews");
    expect(post?.body).toEqual({
      commit_id: HEAD,
      event: "COMMENT",
      body: input.body,
      comments: [
        { path: "a.ts", line: 3, side: "RIGHT", start_line: 2, start_side: "RIGHT", body: "c" },
        { path: "b.ts", line: 1, side: "RIGHT", body: "d" },
      ],
    });
    expect(post?.auth).toBe(`token ${TOKEN}`);
  });

  it("maps a 422 to a fixed unprocessable error without upstream text", async () => {
    const gh = fakeGitHub([], 422);
    const err = await new OctokitWriteAdapter({ token: TOKEN, fetch: gh.fn })
      .createReview(pr, input)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect((err as GitHubError).code).toBe("unprocessable");
    expect((err as Error).message).not.toContain("secret");
  });

  it("finds only the authenticated user's review carrying the marker", async () => {
    const mk = (id: number, login: string, body: string) => ({
      id,
      body,
      user: { login },
      html_url: `https://github.com/acme/shop/pull/7#r${id}`,
      commit_id: HEAD,
    });
    const gh = fakeGitHub([
      mk(1, "attacker", "x <!-- prc-run:r1 -->"),
      mk(2, "me", "y <!-- prc-run:r1 -->"),
    ]);
    const a = new OctokitWriteAdapter({ token: TOKEN, fetch: gh.fn });
    expect((await a.findReviewByMarker(pr, "<!-- prc-run:r1 -->"))?.id).toBe(2);
    expect(await a.findReviewByMarker(pr, "<!-- prc-run:zzz -->")).toBeNull();
    const only = fakeGitHub([mk(1, "attacker", "x <!-- prc-run:r1 -->")]);
    expect(
      await new OctokitWriteAdapter({ token: TOKEN, fetch: only.fn }).findReviewByMarker(
        pr,
        "<!-- prc-run:r1 -->",
      ),
    ).toBeNull();
  });

  it("never exposes the token when inspected or serialised", () => {
    const a = new OctokitWriteAdapter({ token: TOKEN });
    expect(JSON.stringify(a)).not.toContain(TOKEN);
    expect(String(Object.values(a))).not.toContain(TOKEN);
  });
});

describe("FixtureWriteAdapter", () => {
  it("records reviews and finds them by marker", async () => {
    const w = new FixtureWriteAdapter();
    expect(await w.findReviewByMarker(pr, "<!-- prc-run:r1 -->")).toBeNull();
    const posted = await w.createReview(pr, input);
    expect(w.reviews).toHaveLength(1);
    expect((await w.findReviewByMarker(pr, "<!-- prc-run:r1 -->"))?.id).toBe(posted.id);
  });
});
