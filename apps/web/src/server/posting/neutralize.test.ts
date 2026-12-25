import { describe, expect, it } from "vitest";
import {
  cleanSuggestion,
  fenceFor,
  isGitHubUrl,
  neutralizeMarkdown,
  revealHiddenChars,
  suggestionBlock,
} from "./neutralize";

describe("neutralizeMarkdown", () => {
  it("defuses user and team mentions, including after punctuation", () => {
    const out = neutralizeMarkdown("cc @octocat (@org/team) and x/@bob, mail a@b.io");
    expect(out).not.toMatch(/(^|[^\w])@[A-Za-z0-9]/);
    expect(out).toContain("a@b.io");
  });

  it("defuses mentions inside underscore emphasis", () => {
    const out = neutralizeMarkdown("_@octocat_ __@octocat__ _@org/team_ a_b@c.io");
    expect(out).not.toMatch(/_@(octocat|org)/);
    expect(out).toContain("a_b@c.io");
  });

  it("defuses cross-repo references and owner/repo@sha", () => {
    const out = neutralizeMarkdown("see evil/repo#12 and evil/repo@abcdef1234567");
    expect(out).not.toContain("evil/repo#12");
    expect(out).not.toContain("evil/repo@abcdef1234567");
  });

  it("removes images, non-GitHub links and bare URLs but keeps github.com", () => {
    const out = neutralizeMarkdown(
      "![x](https://evil.test/p.png) [a](https://evil.test) [b](javascript:alert(1)) https://evil.test/q www.evil.test [ok](https://github.com/o/r) https://github.com/o/r/pull/1",
    );
    expect(out).not.toContain("evil.test");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("[ok](https://github.com/o/r)");
    expect(out).toContain("https://github.com/o/r/pull/1");
  });

  it("rejects look-alike github hosts and credentials in URLs", () => {
    expect(isGitHubUrl("https://github.com.evil.test/x")).toBe(false);
    expect(isGitHubUrl("https://user:pw@github.com/x")).toBe(false);
    expect(isGitHubUrl("http://github.com/x")).toBe(false);
    expect(isGitHubUrl("https://github.com/x")).toBe(true);
  });

  it("stays linear on pathological input", () => {
    for (const bad of [
      "[](a".repeat(1000),
      "![](a".repeat(1000),
      "a".repeat(5000),
      "a/".repeat(2500),
    ]) {
      const t0 = performance.now();
      neutralizeMarkdown(bad);
      expect(performance.now() - t0).toBeLessThan(100);
    }
  });

  it("removes reference-style link definitions", () => {
    expect(neutralizeMarkdown("[x]: https://evil.test/a")).not.toContain("evil.test");
  });

  it("turns raw HTML, comments and character references into literal text", () => {
    const out = neutralizeMarkdown("<img src=x onerror=1> <!-- hide --> &#64;octocat &lt;");
    expect(out).not.toContain("<");
    expect(out).toContain("&amp;#64;octocat");
  });

  it("shows bidi, zero-width and tag characters visibly", () => {
    const out = neutralizeMarkdown("a‮b​c\u{E0041}");
    expect(out).toBe("a⟨U+202E⟩b⟨U+200B⟩c⟨U+E0041⟩");
    expect(revealHiddenChars("ok")).toBe("ok");
  });

  it("disarms a model-written suggestion fence in prose", () => {
    expect(neutralizeMarkdown("```suggestion\nx\n```")).not.toMatch(/```\s*suggestion/);
  });
});

describe("suggestions", () => {
  it("drops suggestions containing [REDACTED]", () => {
    expect(cleanSuggestion("const k = '[REDACTED]';")).toBeNull();
  });

  it("strips T09 artifacts but keeps legitimate middle dots", () => {
    expect(cleanSuggestion("a <·<·< b …[line cut]\nx⟨U+200B⟩y = '·'")).toBe("a <<< b \nxy = '·'");
  });

  it("returns null for an empty suggestion", () => {
    expect(cleanSuggestion("  \n")).toBeNull();
  });

  it("uses a fence longer than any backtick run inside", () => {
    expect(fenceFor("a")).toBe("```");
    expect(fenceFor("x ``` y")).toBe("````");
    expect(fenceFor("x ````` y ``")).toBe("``````");
    const block = suggestionBlock("```\nboom\n```");
    expect(block.startsWith("````suggestion\n")).toBe(true);
    expect(block.endsWith("\n````")).toBe(true);
  });
});
