export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-4 p-8">
      <h1 className="text-4xl font-semibold tracking-tight">PR Review Copilot</h1>
      <p className="text-lg text-neutral-600 dark:text-neutral-400">
        A Claude Agent SDK reviewer that reads pull requests through a custom MCP server and posts
        structured, line-level findings with a risk score.
      </p>
    </main>
  );
}
