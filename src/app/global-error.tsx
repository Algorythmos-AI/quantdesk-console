// Ported from trading-lab-research@96b66c09 dashboard/src/app/global-error.tsx; changes: the console's words, a light page, and the kill controls.
"use client";

import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { CONTROL_CALL_HEADERS, describeOutcome, KILL_EFFECT, KILL_WORDS, killBody, type Outcome } from "@/lib/control-form";
import { KNOWN_ENGINES } from "@/lib/engines";

// The last boundary: an error in the root layout itself, where the site's own shell and styles may be the thing that
// failed. It draws its own html and body, with inline styles only, and takes nothing from the layout: no stylesheet,
// no router, no store a page fills, none of the console's own components.
//
// It still carries the kills. A kill needs no account and no read, so the three of them are drawn here by this file
// alone and sent to the same `/api/control/kill` the control bar uses, with the same body and the same confirm step,
// and the api's answer is said in the same words (lib/control-form.ts). Nothing that opens risk or needs a list is
// offered on this screen: no arm, no clearing of a kill, no disarm (it names an account, and no list is read here).

const TONE: Record<Outcome["tone"], CSSProperties> = {
  good: { background: "#ecfdf5", borderColor: "#047857", color: "#065f46" },
  warn: { background: "#fffbeb", borderColor: "#b45309", color: "#92400e" },
  bad: { background: "#fef2f2", borderColor: "#b91c1c", color: "#991b1b" },
};
const button: CSSProperties = { font: "inherit", minHeight: 44, padding: "6px 14px", borderRadius: 6, border: "1px solid #6b7280", background: "transparent", color: "inherit", cursor: "pointer" };
const danger: CSSProperties = { ...button, borderColor: "#b91c1c", background: "#fef2f2", color: "#991b1b", fontWeight: 600 };
const field: CSSProperties = { font: "inherit", display: "block", width: "100%", boxSizing: "border-box", minHeight: 44, padding: "6px 10px", marginTop: 4, borderRadius: 6, border: "1px solid #6b7280", background: "#ffffff", color: "inherit" };
const row: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8 };

// "Try again" draws this screen anew when the frame still fails. What the api answered to the last kill, and whether
// one is on its way, are kept here, outside the component, and every drawing of the screen listens to them: the
// answer to a kill is shown by whichever drawing is on screen when it comes, and is still there after a new one. This
// file keeps its own few lines for that, as it takes nothing else from the console (components/client/control-outcome.ts
// does the same for the control bar).
let lastOutcome: Outcome | null = null;
let sending = false;
const listeners = new Set<() => void>();
const tell = () => {
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const outcomeNow = () => lastOutcome;
const sendingNow = () => sending;
const never = () => false;
const none = () => null;
/** Whether a kill is on its way to the api: nothing else is offered on this screen until its answer is in. */
const useSending = () => useSyncExternalStore(subscribe, sendingNow, never);

function KillControls() {
  const [pending, setPending] = useState<1 | 2 | 3 | null>(null);
  const [scope, setScope] = useState("root");
  const [reason, setReason] = useState("OWNER");
  const busy = useSending();
  const outcome = useSyncExternalStore(subscribe, outcomeNow, none);

  const send = async (state: 1 | 2 | 3) => {
    // Set at once, not at the next draw: two confirms in one moment are one kill.
    if (sending) return;
    sending = true;
    lastOutcome = null;
    tell();
    let said: Outcome;
    try {
      const res = await fetch("/api/control/kill", { method: "POST", headers: { ...CONTROL_CALL_HEADERS }, body: JSON.stringify(killBody(scope, state, reason)), credentials: "same-origin" });
      const parsed: unknown = await res.json().catch(() => null);
      said = describeOutcome("kill", res.status, parsed);
    } catch {
      said = describeOutcome("kill", 502, null);
    }
    sending = false;
    lastOutcome = said;
    tell();
    setPending(null);
  };

  return (
    <section aria-labelledby="ge-controls-h" data-testid="global-kill" style={{ border: "1px solid #d1d5db", borderRadius: 8, padding: 16, margin: "0 0 16px" }}>
      <h2 id="ge-controls-h" style={{ fontSize: 16, margin: "0 0 8px" }}>
        Kill controls
      </h2>
      <div style={row}>
        {([1, 2, 3] as const).map((n) => (
          <button key={n} type="button" style={danger} onClick={() => setPending(n)} disabled={busy}>
            Kill {n} · {n === 1 ? "no entries" : n === 2 ? "cancel orders" : "flatten"}
          </button>
        ))}
      </div>
      {pending !== null ? (
        <form
          aria-labelledby="ge-confirm-h"
          data-testid="global-kill-confirm"
          style={{ marginTop: 12, borderTop: "1px solid #d1d5db", paddingTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            void send(pending);
          }}
        >
          <h3 id="ge-confirm-h" style={{ fontSize: 16, margin: "0 0 8px" }}>
            Kill state {pending}: {KILL_WORDS[pending]}
          </h3>
          <label style={{ display: "block", margin: "0 0 8px" }}>
            Applies to
            <select style={field} value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="root">Every engine (root kill)</option>
              {KNOWN_ENGINES.map((e) => (
                <option key={e} value={e}>
                  {e.replaceAll("_", " ")} only
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "block", margin: "0 0 8px" }}>
            Reason code
            <input style={field} value={reason} onChange={(e) => setReason(e.target.value)} pattern="[A-Z0-9_]{2,32}" required />
          </label>
          <p style={{ margin: "0 0 12px", color: "#374151" }}>{KILL_EFFECT[pending]}</p>
          <div style={{ ...row, justifyContent: "flex-end" }}>
            <button type="button" style={button} onClick={() => setPending(null)}>
              Cancel
            </button>
            <button type="submit" style={danger} disabled={busy}>
              Set kill {pending}
            </button>
          </div>
        </form>
      ) : null}
      <div role="status" aria-live="polite" data-testid="global-kill-result">
        {busy ? (
          <p style={{ margin: "12px 0 0", color: "#374151" }}>Sending the kill. Its answer will show here.</p>
        ) : outcome ? (
          <p style={{ margin: "12px 0 0", padding: "8px 10px", borderRadius: 6, border: "1px solid", ...TONE[outcome.tone] }}>
            <strong>{outcome.headline}.</strong> {outcome.detail}
          </p>
        ) : null}
      </div>
      <p style={{ margin: "12px 0 0", color: "#374151", fontSize: 14 }}>
        Only a kill is offered here. Arming, disarming and clearing a kill need the console&apos;s pages, which could not be drawn.
      </p>
    </section>
  );
}

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const sendingKill = useSending();
  return (
    <html lang="en">
      <head>
        <title>The console could not be drawn · QuantDesk</title>
      </head>
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#ffffff", color: "#111827" }}>
        <main style={{ maxWidth: 560, margin: "8vh auto", padding: "0 16px", lineHeight: 1.5 }}>
          <div role="alert" data-testid="global-error">
            <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>The console could not be drawn</h1>
            <p style={{ margin: "0 0 16px", color: "#374151" }}>
              Its frame failed to load, so no page can show and nothing about the desk is known from here. This is not an all-clear. The kill controls below
              take nothing from the page and still work.
              {error.digest ? ` Reference ${error.digest}.` : ""}
            </p>
          </div>
          <KillControls />
          {/* Not while a kill is on its way: its answer is shown on the screen that sent it. */}
          <button type="button" onClick={reset} style={sendingKill ? { ...button, opacity: 0.6, cursor: "default" } : button} disabled={sendingKill}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
