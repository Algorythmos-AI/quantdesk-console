// Ported from trading-lab-research@96b66c09 dashboard/src/app/global-error.tsx; changes: the console's words, a light page, and the kill controls.
"use client";

import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { anySending, askBeforeLeaving, beginCall, CONTROL_CALL_HEADERS, controlKey, controlLabel, dismissCall, endCall, isKept, isSending, KILL_EFFECT, KILL_WORDS, killBody, postControl, type ControlCall, type Outcome } from "@/lib/control-form";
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

// "Try again" draws this screen anew when the frame still fails. The kills on their way and what the api answered to
// the last ones are kept here, outside the component, and every drawing of the screen listens to them: the answer to
// a kill is shown by whichever drawing is on screen when it comes, and is still there after a new one. This file keeps
// its own few lines for that, as it takes nothing else from the console (components/client/control-outcome.ts does
// the same for the control bar; the rules of the list are the same ones, lib/control-form.ts).
//
// A kill is never held back by another kill: each has its own line, and only the very same one (same level, same
// scope) is not sent twice at once. One with no answer in time ends as "outcome unknown", in words.
let calls: readonly ControlCall[] = [];
const listeners = new Set<() => void>();
// A reload or a closed tab can cancel a kill that is out: the browser asks before leaving while one is.
const beforeLeaving = (e: BeforeUnloadEvent) => askBeforeLeaving(e, calls);
let asking = false;
const tell = () => {
  // Listened to only while a call is out, so a page with nothing out is left as freely as any other.
  const out = anySending(calls);
  if (typeof window !== "undefined" && out !== asking) {
    if (out) window.addEventListener("beforeunload", beforeLeaving);
    else window.removeEventListener("beforeunload", beforeLeaving);
    asking = out;
  }
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const callsNow = () => calls;
const NONE: readonly ControlCall[] = [];
const none = () => NONE;
const useCalls = () => useSyncExternalStore(subscribe, callsNow, none);

function KillControls() {
  const [pending, setPending] = useState<1 | 2 | 3 | null>(null);
  const [scope, setScope] = useState("root");
  const [reason, setReason] = useState("OWNER");
  const held = useCalls();
  // This same kill is on its way: it is not sent a second time. Any other kill is.
  const out = pending !== null && isSending(held, controlKey("kill", pending, scope));

  // Every kill opens on "every engine": where the one before was left is never carried over.
  const open = (n: 1 | 2 | 3) => {
    setScope("root");
    setPending(n);
  };

  const send = async (state: 1 | 2 | 3) => {
    const key = controlKey("kill", state, scope);
    // Set at once, not at the next draw: two confirms in one moment are one kill.
    const next = beginCall(calls, key, controlLabel("kill", state, scope), { kind: "kill", scope });
    if (next === null) return;
    calls = next;
    tell();
    setPending(null);
    const said: Outcome = await postControl("kill", { ...CONTROL_CALL_HEADERS }, killBody(scope, state, reason));
    calls = endCall(calls, key, said);
    tell();
  };

  return (
    <section aria-labelledby="ge-controls-h" data-testid="global-kill" style={{ border: "1px solid #d1d5db", borderRadius: 8, padding: 16, margin: "0 0 16px" }}>
      <h2 id="ge-controls-h" style={{ fontSize: 16, margin: "0 0 8px" }}>
        Kill controls
      </h2>
      <div style={row}>
        {([1, 2, 3] as const).map((n) => (
          <button key={n} type="button" style={danger} onClick={() => open(n)}>
            Kill {n} · {n === 1 ? "no entries" : n === 2 ? "cancel orders" : "flatten"}…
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
          {out ? (
            <p style={{ margin: "0 0 12px", color: "#92400e" }} data-testid="global-kill-out">
              This same kill is on its way and has no answer yet, so it is not sent a second time. A kill of another level, or on another scope, can be sent now.
            </p>
          ) : null}
          <div style={{ ...row, justifyContent: "flex-end" }}>
            <button type="button" style={button} onClick={() => setPending(null)}>
              Cancel
            </button>
            <button type="submit" style={out ? { ...danger, opacity: 0.6, cursor: "default" } : danger} disabled={out}>
              Set kill {pending}
            </button>
          </div>
        </form>
      ) : null}
      <div role="status" aria-live="polite" data-testid="global-kill-result">
        {held.map((c) =>
          c.outcome ? (
            <p key={c.key} style={{ margin: "12px 0 0", padding: "8px 10px", borderRadius: 6, border: "1px solid", ...TONE[c.outcome.tone] }}>
              <strong>{c.outcome.headline}.</strong> {c.label}: {c.outcome.detail}
              {isKept(c) ? (
                <button
                  type="button"
                  style={{ ...button, display: "block", marginTop: 8 }}
                  aria-label={`Dismiss: ${c.label}`}
                  onClick={() => {
                    calls = dismissCall(calls, c.key);
                    tell();
                  }}
                >
                  Dismiss
                </button>
              ) : null}
            </p>
          ) : (
            <p key={c.key} style={{ margin: "12px 0 0", color: "#374151" }}>
              <strong>Sending: {c.label}.</strong> Sent, no answer yet. Its answer will show here. Every other kill can still be sent.
            </p>
          ),
        )}
      </div>
      <p style={{ margin: "12px 0 0", color: "#374151", fontSize: 14 }}>
        Only a kill is offered here. Arming, disarming and clearing a kill need the console&apos;s pages, which could not be drawn.
      </p>
    </section>
  );
}

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const sendingKill = anySending(useCalls());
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
