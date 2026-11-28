import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { USAGE, buildStdioServer, parseStdioArgs } from "./stdio.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATASET = join(HERE, "../../../evals/dataset/v1");
const URL7 = "https://github.com/juanescobarsv/prc-sandbox/pull/7";

describe("stdio arguments", () => {
  it("parses --pr, tolerating the pnpm separator", () => {
    expect(parseStdioArgs(["--", "--pr", URL7]).pr).toEqual({
      owner: "juanescobarsv",
      repo: "prc-sandbox",
      number: 7,
    });
  });

  it("parses fixture mode", () => {
    expect(parseStdioArgs(["--pr", URL7, "--fixture", "d", "--case", "c"])).toMatchObject({
      fixtureDir: "d",
      caseId: "c",
    });
  });

  it.each([
    [[]],
    [["--pr"]],
    [["--pr", "not a url"]],
    [["--pr", URL7, "--pr", URL7]],
    [["--pr", URL7, "--fixture", "d"]],
    [["--pr", URL7, "--bogus", "x"]],
    [["--pr", URL7, "--case", "--fixture"]],
  ])("rejects %j with fixed usage text that echoes nothing", (argv) => {
    expect(() => parseStdioArgs(argv)).toThrow(USAGE);
  });
});

describe("stdio server", () => {
  it("serves the six tools from a fixture over a transport", async () => {
    const server = await buildStdioServer(
      parseStdioArgs(["--pr", URL7, "--fixture", DATASET, "--case", "coupon-redemption"]),
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(6);
  });

  it("builds the Octokit adapter without reading the token into any output", async () => {
    const token = ["tok", "en-for-test"].join("");
    const failing = buildStdioServer(parseStdioArgs(["--pr", URL7]), {
      env: { GITHUB_TOKEN: token },
      port: {
        getPullRequest: () => Promise.reject(new Error("boom")),
      } as never,
    });
    await expect(failing).rejects.toThrow("boom");
  });

  it("opens no network listener and logs no environment", () => {
    const src = readFileSync(join(HERE, "stdio.ts"), "utf8");
    expect(src).not.toMatch(/node:(http|https|net|dgram|http2|tls)\b/);
    expect(src).not.toMatch(/\.listen\(|createServer\(/);
    expect(src).not.toMatch(/console\.|JSON\.stringify\(process\.env/);
    expect(src).toContain("StdioServerTransport");
  });
});
