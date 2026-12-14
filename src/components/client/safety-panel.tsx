"use client";

import { Badge } from "@/components/ui/badge";
import { describeAge } from "@/lib/freshness";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { ageSafetyView, type SafetyView, type Tone } from "@/lib/safety";
import { NOT_CURRENT_AFTER_S, useAgeS } from "./currency";

const OVERALL: Record<SafetyView["overall"] | "held_idle" | "not_current" | "rereading", { tone: Tone; word: string; line: string }> = {
  rereading: { tone: "warn", word: "Being read again", line: "What is shown is the last answer, from before this page was opened. It is not an all-clear until the new answer is in." },
  on: { tone: "bad", word: "A switch is on", line: "At least one kill or latch is in force." },
  unknown: { tone: "warn", word: "Not known", line: "At least one source is missing or in dispute. This is not an all-clear." },
  stale: { tone: "warn", word: "A source is late", line: "No switch reads on, but a source is late, so this may no longer hold." },
  held: { tone: "warn", word: "Entries held", line: "Execution holds new entries on an armed account while the market is open, or not known to be closed. No kill is set: each held engine's tile says why." },
  held_idle: { tone: "neutral", word: "Held, not trading", line: "Execution holds new entries, but the account is not armed or the market is closed, so no trade is missed. No kill is set." },
  clear: { tone: "good", word: "All clear", line: "Every switch reads off from a fresh source." },
  not_current: { tone: "warn", word: "Not current", line: "This page has stopped refreshing, so none of it can be trusted as the present state. Reload it." },
};

// The safety view as last read, with the stamp of the draw it came with. It is kept outside any component, like the
// control bar's lists: the card is on the page at once and is never replaced or taken off by a read that is slow, has
// failed or could not be drawn. `view` null: the desk was read but the switches could not be worked out from it.
type Held = { view: SafetyView | null; stamp: number };
let held: Held | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Hands the safety view of the latest draw to the card. Draws nothing. */
export function SafetySync({ view, stamp }: Held) {
  // Before the browser paints: the card never shows the draw before this one beside the panes of this one.
  useLayoutEffect(() => {
    held = { view, stamp };
    for (const fn of [...listeners]) fn();
  }, [view, stamp]);
  return null;
}

/**
 * The inside of the safety card. Before anything has been read it says so, in words and never as an all-clear. After
 * that it shows the last view read, at its true age: a page whose reads have stopped answering keeps the last known
 * switches on screen, turning late and then "not current", and a switch that is on stays shown.
 *
 * `stamp` is the stamp of the draw this card belongs to. While the view it holds is from an earlier draw (a page
 * just opened whose own read is not in yet), an "all clear" is not repeated: the card says it is being read again.
 */
export function SafetyPanelHost({ stamp }: { stamp: number }) {
  const h = useSyncExternalStore(subscribe, () => held, () => null);
  if (h === null) {
    return (
      <p role="status" data-testid="safety-reading" className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="warn" unknown>
          Being read
        </Badge>
        <span className="text-muted-foreground">No switch is known yet. This is not an all-clear. The owner controls work without it.</span>
      </p>
    );
  }
  if (h.view === null) {
    return (
      <p role="alert" data-testid="safety-panel" data-overall="unknown" className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="warn" unknown>
          Not known
        </Badge>
        <span className="text-muted-foreground">The switches could not be worked out from what was read. This is not an all-clear. The owner controls still work.</span>
      </p>
    );
  }
  return <SafetyPanel view={h.view} stamp={h.stamp} earlier={h.stamp !== stamp} />;
}

/**
 * The safety tiles: three states, never colour alone, and never "all clear" while a source is stale, unknown or in
 * dispute (#707), nor once the page itself has stopped being redrawn. The sources' ages count on in the browser. A "switch is on" stays shown: a stopped page
 * never hides a kill, it only stops claiming that nothing is wrong.
 */
export function SafetyPanel({ view: drawn, stamp, earlier = false }: { view: SafetyView; stamp: number; earlier?: boolean }) {
  const age = useAgeS(stamp);
  // Every source is as old as the server found it plus the time since: one that passes its limit here turns late here.
  const view = ageSafetyView(drawn, age);
  const stalled = age > NOT_CURRENT_AFTER_S;
  // A switch that is on, or a state already unknown, is shown as it is. Anything that vouches for the desk is not
  // repeated from an earlier draw or from a page that has stopped being redrawn.
  const word = view.overall === "held" && !view.heldUrgent ? "held_idle" : view.overall;
  const overall = view.overall === "on" ? "on" : stalled ? "not_current" : earlier && view.overall !== "unknown" ? "rereading" : word;
  const o = OVERALL[overall];
  return (
    <div data-testid="safety-panel" data-overall={overall}>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={o.tone} unknown={overall === "unknown" || overall === "not_current" || overall === "rereading"}>
          {o.word}
        </Badge>
        <span className="text-muted-foreground">{o.line}</span>
      </p>
      <ul className={`mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 ${stalled || overall === "rereading" ? "opacity-60" : ""}`}>
        {view.tiles.map((t) => (
          <li key={t.key} data-testid={`tile-${t.key}`} data-on={String(t.on)} className="border-border rounded-md border p-3">
            <p className="text-muted-foreground text-xs">{t.label}</p>
            <p className="mt-1">
              <Badge tone={t.tone} unknown={t.on === null}>
                {t.word}
              </Badge>
            </p>
            {t.detail ? <p className="text-muted-foreground mt-1 text-xs">{t.detail}</p> : null}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-3 text-xs">
        Sources:{" "}
        {view.sources.map((s, i) => (
          <span key={s.key}>
            {i > 0 ? " · " : ""}
            {s.label} {s.state === "read" ? (s.fresh && s.fresh.state !== "unknown" ? describeAge(s.fresh.ageS) : "read, age unknown") : s.state === "no_data" ? "none sent yet" : "unreadable"}
            {s.stale ? " (late)" : ""}
          </span>
        ))}
      </p>
    </div>
  );
}
