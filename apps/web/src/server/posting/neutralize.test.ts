import { describe, expect, it } from "vitest";
import { convertUnsafe } from "cmark-gfm-js";
import {
  cleanSuggestion,
  couldEscapeFence,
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

/**
 * What is live when GitHub's own parser (cmark-gfm) renders the text: mentions outside code, links
 * and images that leave github.com, and raw HTML. Code is replaced by a character that is no word.
 */
function live(markdown: string): string[] {
  const html = convertUnsafe(markdown);
  const found = [...html.matchAll(/(?:href|src)="([^"]*)"/g)]
    .map((m) => m[1] ?? "")
    .filter((url) => !/^(?:https:\/\/github\.com(?:[/?#]|$)|mailto:)/.test(url));
  const prose = html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, "\u0001");
  if (/(^|[^A-Za-z0-9])@octocat/.test(prose.replace(/<[^>]*>/g, ""))) found.push("mention");
  if (/<(?:b|img|details)[ >]/.test(prose)) found.push("html");
  return found;
}

describe("neutralizeMarkdown leaves code alone", () => {
  it.each([
    "Return `Promise<User[]>` here.",
    "`if (!['admin','owner'].includes(role)) deny()`",
    "Call `handlers[name](req, res)` instead.",
    "Add `@Injectable()` to the class.",
    "`a && b &lt; c` and ``x ` @octocat``",
    "Text\n\n```ts\n@Injectable()\nclass A<T> { m = handlers[name](req); }\n```\n\nMore `a<b>`.",
    "- `Map<K, V>` leaks\n- `@Get()` is missing\n\n1. `a | b`",
    "Use `${a}` and `${b}<c>`.",
  ])("keeps %j", (text) => {
    expect(neutralizeMarkdown(text)).toBe(text);
    expect(live(text)).toEqual([]);
  });

  it("still defuses prose around code", () => {
    const out = neutralizeMarkdown("`a<b>` @octocat <b>x</b> https://evil.test `d`@org/team");
    expect(out).toBe("`a<b>` ＠octocat &lt;b>x&lt;/b> [link removed] `d`＠org/team");
  });

  const TABLE = "|-|-|";
  it.each([
    ["escaped backticks", "\\`@octocat\\`"],
    ["an unmatched run", "`@octocat"],
    ["runs of different length", "``@octocat`"],
    ["a span closed on the next line", "`a\nb` @octocat `c`"],
    ["spans that end at a blank line", "`a\n\n@octocat `b`"],
    ["spans that end at a list item", "`a\n- @octocat `b`"],
    ["a backtick inside an HTML attribute", '<a title="`">`@octocat`'],
    ["a table cell that splits a span", `| a | b |\n${TABLE}\n| \`x | @octocat\` |`],
    ["a table without outer pipes", "a | b\n-|-\n`x | @octocat`"],
    ["a delimiter row inside a span", `a | b \`\n${TABLE}\n\` | \`x | @octocat\``],
    ["a delimiter row inside a list", `- a | b\n  ${TABLE}\n  \`x | @octocat\``],
    ["a single-column table", "| a |\n:-\n`x | @octocat`"],
    ["a backtick swallowed by a bare URL", "https://github.com/a` x` `@octocat` `"],
    ["the same after a non-breaking space", "https://github.com/\u00a0`@octocat`"],
    ["a backtick swallowed by a link", "[a](`) x` `@octocat` `b`"],
    ["a backtick swallowed by a link title", "[a](x '`') x` `@octocat` `b`"],
    ["a footnote read as a definition", "> [^1]: a '`\n> '\n> `@octocat` `b`"],
    ["a footnote line inside a span", "`a\n[^1]: b` `@octocat` `c`"],
    ["a definition title", "- [x]: /a '`\n  '\n  `@octocat` `b`"],
    ["indented code", "x\n\n    @octocat"],
    ["a run too long for cmark-gfm", `${"`".repeat(81)}@octocat${"`".repeat(81)}`],
    ["a fence in a deep quote", `${"> ".repeat(120)}\`\`\`\n${"> ".repeat(120)}@octocat`],
    ["a fence in a deep list", `${"- ".repeat(120)}\`\`\`\n${"  ".repeat(120)}@octocat`],
    ["a fence closed early", "```\na\n````\n@octocat\n```"],
    ["a fence closed by an indented line", "```\na\n  ```\n@octocat\n```"],
    ["a fence that starts inside another", "~~~\n\n```\n~~~\n@octocat\n```"],
    ["a carriage return as a line break", "```\ra\r```\r@octocat `b`"],
    ["forged placeholders", "\u00010\u0002 `a` @octocat"],
    ["an entity", "&#96;@octocat&#96;"],
  ])("does not mistake prose for code: %s", (_n, text) => {
    const out = neutralizeMarkdown(text);
    expect(out).not.toMatch(/(^|[^A-Za-z0-9])@octocat/);
    expect(live(out)).toEqual([]);
  });

  it.each(["suggestion", "Suggestion", "&#115;uggestion", "mermaid", "geojson", "math"])(
    "never leaves a fence GitHub would act on: %s",
    (lang) => {
      for (const mark of ["```", "~~~~"]) {
        const html = convertUnsafe(neutralizeMarkdown(`${mark} ${lang}\nx\n${mark}`));
        expect(html).toContain("<pre");
        expect(html).not.toMatch(/(?:lang="|language-)(?:suggestion|mermaid|geojson|math)/i);
        const tight = convertUnsafe(neutralizeMarkdown(`${mark}${lang}\nx\n${mark}`));
        expect(tight).not.toMatch(/(?:lang="|language-)(?:suggestion|mermaid|geojson|math)/i);
      }
    },
  );

  it("the check itself sees live text", () => {
    expect(live("@octocat")).toEqual(["mention"]);
    expect(live("a | b\n-|-\n`x | @octocat`")).toEqual(["mention"]);
    expect(live("`@octocat` https://github.com/o/r")).toEqual([]);
    expect(live("<b>x</b> [a](https://evil.test)")).toEqual(["https://evil.test", "html"]);
  });

  it.each([
    "[[a]](//evil.test)",
    "[a\\]](//evil.test)",
    "[x]\n\n[x]:\n//evil.test",
    "- [x]: //evil.test\n\n[x]",
    "https://evil.test(//evil.test)",
    "https://evil.test(//evil.test '`') x` `@octocat` `b`",
    "a | b\n-|-\nhttps://github.com/x|https://evil.test",
    "[a](https://github.com\\@evil.test)",
    "_https://evil.test_ ftp://evil.test",
    "https://github.com(a@evil.test/p",
    "https://github.com)a@evil.test/p",
    "https://github.com[a@evil.test/p",
    "https://github.com]a@evil.test/p",
    "https://github.com>a@evil.test/p",
    "(https://GitHub.com(a@evil.test/p)",
    "www.(a.evil.test/p",
    "https://github.com\u00a0@evil.test/p",
    "[a](https://github.com\u00a0@evil.test/p)",
  ])("removes the foreign link in %j", (text) => {
    expect(live(text)).not.toEqual([]);
    expect(live(neutralizeMarkdown(text))).toEqual([]);
  });

  it("keeps a bare GitHub URL only with a path or as a word of its own", () => {
    const ok = "https://github.com https://github.com/o/r (https://github.com/o/r)";
    expect(neutralizeMarkdown(ok)).toBe(ok);
    expect(neutralizeMarkdown("https://github.com(x")).not.toContain("github.com");
  });

  it("removes xmpp and mailto links", () => {
    const out = neutralizeMarkdown("xmpp:a@evil.test/p XMPP:b@evil.test (mailto:c@evil.test)");
    expect(out).toBe("[link removed] [link removed] ([link removed])");
  });

  it("leaves nothing live in generated mixes, as cmark-gfm renders them", () => {
    const words = ["`", "`", "``", "`x`", "`@octocat`", "`<b>`", "@octocat", " ", " ", "\\", "<b>"];
    const links = [
      "[a](https://evil.test)",
      "](",
      ")",
      "https://github.com/x",
      "www.evil.test",
      "'",
      "[",
      "]",
      "(",
      "//evil.test",
      "_",
      "ftp://evil.test",
      "https://github.com",
      "a@evil.test/p",
      ">",
    ];
    const blocks = [
      "\n",
      "\n",
      "\n\n",
      "\n\n```\n",
      "\n```\n\n",
      "~~~\n",
      "- ",
      "> ",
      "1. ",
      "    ",
    ];
    const rows = [
      "|",
      " | ",
      "\n|-|-|\n",
      "\n-|-\n",
      "\n:-\n",
      "[^1]: ",
      "[x]: ",
      "$",
      "\t",
      "&#96;",
    ];
    const parts = [...words, ...links, ...blocks, ...rows];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let kept = 0;
    for (let i = 0; i < 20_000; i++) {
      // Short mixes of few parts keep code often; long ones reach odd structures.
      const pool = i % 2 === 0 ? words : parts;
      const text = Array.from({ length: 3 + next(12) }, () => pool[next(pool.length)]).join("");
      const out = neutralizeMarkdown(text);
      if (/`[^`]*(?:@octocat|<b>)[^`]*`/.test(out)) kept++;
      expect(live(out), JSON.stringify(text)).toEqual([]);
    }
    expect(kept).toBeGreaterThan(500);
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

  it("sees when suggested code could close a fence left open before it", () => {
    expect(couldEscapeFence("~~~\nopen", "a\n~~~\n@octocat")).toBe(true);
    expect(couldEscapeFence("``````\nopen", "a\n``````\n@octocat")).toBe(true);
    expect(couldEscapeFence("plain", "a\n~~~\nb")).toBe(false);
    expect(couldEscapeFence("```\na\n```", "const a = 1;")).toBe(false);
  });
});
