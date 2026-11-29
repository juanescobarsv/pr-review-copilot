"use client";

// Replaces the root layout when it fails, so it brings its own html and body and cannot rely on the
// app stylesheet. CSS system colors (Canvas, CanvasText, GrayText) follow light and dark without hex
// values. Fixed copy only: the thrown value is never rendered.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" style={{ colorScheme: "light dark" }}>
      <body
        style={{
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
          fontSize: 13,
          lineHeight: 1.45,
          background: "Canvas",
          color: "CanvasText",
          margin: 0,
        }}
      >
        <main style={{ maxWidth: 512, margin: "0 auto", padding: 24 }}>
          <h1 style={{ fontSize: 20, fontWeight: 600 }}>Something went wrong</h1>
          <p role="alert">
            The application hit an unexpected problem. Try again, and if it keeps failing, come back
            later.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              minHeight: 32,
              padding: "0 12px",
              fontSize: 13,
              border: "1px solid GrayText",
              borderRadius: 6,
              background: "Canvas",
              color: "CanvasText",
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
