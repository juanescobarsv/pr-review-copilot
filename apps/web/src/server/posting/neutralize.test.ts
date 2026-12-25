import { describe, expect, it } from "vitest";
import { fromMarkdown } from "mdast-util-from-markdown";
import {
  cleanSuggestion,
  fenceFor,
  isGitHubUrl,
  neutralizeInline,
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

/** What GitHub would treat as prose: the text of every node that is not code. */
function proseOf(markdown: string): string {
  const out: string[] = [];
  const walk = (n: { type: string; value?: string; children?: unknown[] }) => {
    if (n.type === "text" || n.type === "html") out.push(n.value ?? "");
    for (const c of n.children ?? []) walk(c as typeof n);
  };
  walk(fromMarkdown(markdown) as Parameters<typeof walk>[0]);
  return out.join("\n");
}

describe("neutralizeMarkdown leaves code alone", () => {
  it.each([
    "Return `Promise<User[]>` here.",
    "`if (!['admin','owner'].includes(role)) deny()`",
    "Call `handlers[name](req, res)` instead.",
    "Add `@Injectable()` to the class.",
    "`a && b &lt; c` and ``x ` @octocat``",
    "```ts\n@Injectable()\nclass A<T> { m = handlers[name](req); }\n```",
    "~~~\nfetch('https://api.test/x')\n~~~",
    "- item\n\n  ```sql\n  select a <> b -- @x\n  ```\n- `![a](b)`",
    "Use `${a}` and `${b}<c>` in [`handlers[0]`](https://github.com/o/r).",
  ])("keeps %j", (text) => {
    expect(neutralizeMarkdown(text)).toBe(text);
  });

  it("still defuses prose around code", () => {
    const out = neutralizeMarkdown(
      "`a<b>` @octocat <b>x</b> [`c[0]`](https://evil.test) `d`@org/team ![`e`](https://evil.test/p.png)",
    );
    expect(out).toContain("`a<b>`");
    expect(out).toContain("`c[0]` [link removed]");
    expect(out).toContain("[image removed: `e`]");
    expect(out).not.toContain("evil.test");
    expect(out).not.toMatch(/@(octocat|org)/);
    expect(out).toContain("&lt;b>x&lt;/b>");
  });

  it.each([
    ["escaped backticks", "\\`@octocat\\`"],
    ["an unmatched run", "`@octocat"],
    ["runs of different length", "``@octocat`"],
    ["a span closed on the next line", "`a\nb` @octocat `c`"],
    ["spans that end at a blank line", "`a\n\n@octocat `b`"],
    ["spans that end at a list item", "`a\n- @octocat `b`"],
    ["a backtick inside an HTML attribute", '<a title="`">`@octocat`'],
    ["a table cell that splits a span", "| a | b |\n|---|---|\n| `x | @octocat` |"],
    ["a table without outer pipes", "a | b\n-|-\n`x | @octocat`"],
    ["a backtick swallowed by a bare URL", "https://github.com/a` x` `@octocat` `"],
    ["a footnote read as a definition", "> [^1]: a '`\n> '\n> `@octocat` `b`"],
    ["a definition title", "- [x]: /a '`\n  '\n  `@octocat` `b`"],
    ["indented code", "x\n\n    @octocat"],
    ["forged placeholders", "\u00010\u0002 `a` @octocat"],
    ["an entity", "&#96;@octocat&#96;"],
  ])("does not mistake prose for code: %s", (_n, text) => {
    const out = neutralizeMarkdown(text);
    expect(out).not.toMatch(/(^|[^A-Za-z0-9])@octocat/);
  });

  it.each(["suggestion", "Suggestion", "&#115;uggestion", "mermaid", "geojson", "math"])(
    "never leaves a fence GitHub would act on: %s",
    (lang) => {
      const out = neutralizeMarkdown(`~~~~ ${lang}\na<b\n~~~~`);
      const [node] = fromMarkdown(out).children;
      expect(node?.type).toBe("code");
      expect(node?.type === "code" && node.lang).not.toMatch(/^(suggestion|mermaid|geojson|math)/i);
      expect(out).toContain("a<b");
    },
  );

  it("leaves no mention, link or tag in the prose of generated mixes", () => {
    const parts = ["`", "``", "```\n", "\n", "\n\n", "- ", "> ", "@octocat", " ", "\\", "<b>"];
    parts.push("[a](https://evil.test)", "https://github.com/x", "|", "|-|-|\n", "[x]: ");
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const text = Array.from({ length: 12 }, () => parts[next(parts.length)]).join("");
      const prose = proseOf(neutralizeMarkdown(text));
      expect(prose, JSON.stringify(text)).not.toMatch(/(^|[^A-Za-z0-9])@octocat|evil\.test/);
    }
  });

  it("stays fast on pathological code", () => {
    for (const bad of ["`a".repeat(2000), "`a` ".repeat(1250), "> ".repeat(2000) + "`a`"]) {
      const t0 = performance.now();
      neutralizeMarkdown(bad);
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });

  it("treats a title as one line of inline text", () => {
    expect(neutralizeInline("Return\n`Map<K, V>` early")).toBe("Return `Map<K, V>` early");
    expect(neutralizeInline("    @octocat")).not.toContain("@octocat");
    expect(neutralizeInline("~~~ @octocat")).not.toContain("@octocat");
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
