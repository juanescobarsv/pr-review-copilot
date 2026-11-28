// Entry without `node:fs` (it still needs `node:crypto`). File-system loading lives in
// `./fixture-fs.js`, exported as `@prc/mcp-server/github/fs`.
export {
  FixtureGitHubAdapter,
  PrFixture,
  blobSha,
  computeChangedFiles,
  treeSha,
  type ComputedChanges,
  type PrFixtureInput,
} from "./fixture.js";
