import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DARK_TOKENS } from "./dark-tokens";

describe("DARK_TOKENS", () => {
  it("matches the dark block of tokens.css", () => {
    const css = readFileSync(resolve(__dirname, "../app/tokens.css"), "utf8");
    const start = css.indexOf(':root, [data-theme="dark"]');
    const dark = css.slice(start, css.indexOf("}", start));
    for (const [name, value] of Object.entries(DARK_TOKENS)) {
      expect(dark, name).toMatch(new RegExp(`--${name}: ${value};`));
    }
  });
});
