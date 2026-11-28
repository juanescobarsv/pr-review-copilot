import { pinnedFetch, mapGitHubError } from "@prc/mcp-server/github";
import {
  GITHUB_LIMITS,
  GitHubError,
  PostedReview,
  type CreateReviewInput,
  type GitHubWritePort,
  type PullRequestRef,
} from "@prc/shared";
import { z } from "zod";

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_REVIEW_PAGES = 5;
const PER_PAGE = 100;

const MeRaw = z.object({ login: z.string().min(1) });
const ReviewRaw = z.object({
  id: z.number().int(),
  body: z.string().nullable().optional(),
  user: z.object({ login: z.string() }).nullable().optional(),
  html_url: z.string(),
  commit_id: z.string().nullable().optional(),
});

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) throw new GitHubError("unprocessable");
  return r.data;
}

export interface OctokitWriteAdapterOptions {
  /** Required: a review is always posted as the token's user. */
  token: string;
  /** Test seam: the HTTP layer. */
  fetch?: typeof fetch;
}

/**
 * Posts one review as the authenticated user. Separate from the read adapter on purpose: the read
 * adapter refuses every non-GET request. The only write it can issue is `POST .../reviews`, and
 * `createReview` accepts only `CreateReviewInput` (event is the literal COMMENT).
 */
export class OctokitWriteAdapter implements GitHubWritePort {
  // Private: the token must not show up in util.inspect or JSON.stringify of the adapter.
  readonly #opts: OctokitWriteAdapterOptions;
  #client: Promise<import("octokit").Octokit> | undefined;
  #me: Promise<string> | undefined;

  constructor(opts: OctokitWriteAdapterOptions) {
    this.#opts = { ...opts };
  }

  toJSON(): string {
    return "OctokitWriteAdapter";
  }

  async #octokit(): Promise<import("octokit").Octokit> {
    this.#client ??= (async () => {
      const { Octokit } = await import("octokit");
      const noop = (): void => {};
      return new Octokit({
        auth: this.#opts.token,
        userAgent: "pr-review-copilot",
        throttle: { enabled: false },
        retry: { enabled: false },
        log: { debug: noop, info: noop, warn: noop, error: noop },
        request: {
          log: { debug: noop, info: noop, warn: noop, error: noop },
          fetch: pinnedFetch(this.#opts.fetch ?? globalThis.fetch, REQUEST_TIMEOUT_MS),
        },
      });
    })();
    return this.#client;
  }

  async #request(route: string, params: Record<string, unknown>): Promise<unknown> {
    try {
      return (await (await this.#octokit()).request(route, params)).data;
    } catch (err) {
      throw mapGitHubError(err);
    }
  }

  async #login(): Promise<string> {
    this.#me ??= this.#request("GET /user", {}).then((d) => parse(MeRaw, d).login);
    try {
      return await this.#me;
    } catch (err) {
      this.#me = undefined;
      throw err;
    }
  }

  async findReviewByMarker(pr: PullRequestRef, marker: string): Promise<PostedReview | null> {
    const me = (await this.#login()).toLowerCase();
    for (let page = 1; page <= MAX_REVIEW_PAGES; page++) {
      const data = await this.#request("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
        owner: pr.owner,
        repo: pr.repo,
        pull_number: pr.number,
        per_page: PER_PAGE,
        page,
      });
      const rows = parse(z.array(ReviewRaw), data);
      for (const r of rows) {
        // Only the authenticated user's own reviews count: anyone can paste a marker into theirs.
        if (r.user?.login.toLowerCase() !== me) continue;
        if (!(r.body ?? "").includes(marker) || !r.commit_id) continue;
        return parse(PostedReview, { id: r.id, htmlUrl: r.html_url, commitId: r.commit_id });
      }
      if (rows.length < PER_PAGE) return null;
    }
    return null;
  }

  async createReview(pr: PullRequestRef, input: CreateReviewInput): Promise<PostedReview> {
    const data = await this.#request("POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
      owner: pr.owner,
      repo: pr.repo,
      pull_number: pr.number,
      commit_id: input.commitId,
      event: "COMMENT",
      body: input.body.slice(0, GITHUB_LIMITS.reviewBody),
      comments: input.comments.map((c) => ({
        path: c.path,
        line: c.line,
        side: "RIGHT",
        ...(c.startLine === undefined ? {} : { start_line: c.startLine, start_side: "RIGHT" }),
        body: c.body,
      })),
    });
    const raw = parse(ReviewRaw, data);
    return parse(PostedReview, { id: raw.id, htmlUrl: raw.html_url, commitId: input.commitId });
  }
}

/**
 * Fixture writer for `GITHUB_ADAPTER=fixture`: nothing leaves the process. The service stores the
 * payload in `posted_reviews`; this keeps an in-memory copy per instance for tests.
 */
export class FixtureWriteAdapter implements GitHubWritePort {
  readonly reviews: { pr: PullRequestRef; input: CreateReviewInput; posted: PostedReview }[] = [];

  async findReviewByMarker(pr: PullRequestRef, marker: string): Promise<PostedReview | null> {
    const key = `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();
    const hit = this.reviews.find(
      (r) =>
        `${r.pr.owner}/${r.pr.repo}#${r.pr.number}`.toLowerCase() === key &&
        r.input.body.includes(marker),
    );
    return hit?.posted ?? null;
  }

  async createReview(pr: PullRequestRef, input: CreateReviewInput): Promise<PostedReview> {
    const id = 9_000_000 + this.reviews.length + 1;
    const posted = PostedReview.parse({
      id,
      htmlUrl: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}#pullrequestreview-${id}`,
      commitId: input.commitId,
    });
    this.reviews.push({ pr, input, posted });
    return posted;
  }
}
