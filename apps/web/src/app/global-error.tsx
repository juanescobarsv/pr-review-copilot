"use client";

// Replaces the root layout when it fails, so it brings its own html and body (no Tailwind classes
// that depend on the layout). Fixed copy only: the thrown value is never rendered.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: "Arial, Helvetica, sans-serif",
          color: "#171717",
          background: "#ffffff",
          margin: 0,
        }}
      >
        <main style={{ maxWidth: 768, margin: "0 auto", padding: 32 }}>
          <h1 style={{ fontSize: 30, fontWeight: 600 }}>Something went wrong</h1>
          <p role="alert" style={{ color: "#525252" }}>
            The application hit an unexpected problem. Try again, and if it keeps failing, come back
            later.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              padding: "6px 12px",
              fontSize: 14,
              border: "1px solid #a3a3a3",
              borderRadius: 4,
              background: "#ffffff",
              color: "#171717",
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
