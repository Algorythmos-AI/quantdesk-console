// Ported from trading-lab-research@96b66c09 dashboard/src/app/global-error.tsx; changes: the console's words and a light page.
"use client";

// The last boundary: an error in the root layout itself, where the site's own shell and styles may be the thing that
// failed. It draws its own html and body, with inline styles only.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#ffffff", color: "#111827" }}>
        <main role="alert" style={{ maxWidth: 560, margin: "15vh auto", padding: "0 16px", lineHeight: 1.5 }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>The console could not be drawn</h1>
          <p style={{ margin: "0 0 16px", color: "#374151" }}>
            Its frame failed to load, so no page can show and nothing about the desk is known from here. This page sent nothing and changed nothing.
            {error.digest ? ` Reference ${error.digest}.` : ""}
          </p>
          <button
            type="button"
            onClick={reset}
            style={{ font: "inherit", minHeight: 44, padding: "6px 14px", borderRadius: 6, border: "1px solid #6b7280", background: "transparent", color: "inherit", cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
