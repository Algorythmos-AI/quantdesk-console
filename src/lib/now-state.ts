// Ported from trading-lab-research@96b66c09 dashboard/src/lib/gap-hunter-now.ts (hero, eventWords, dayRail, Rung ladder); changes: the inputs are an engine's snapshot and order events from quantdesk-api, the words come from the order_event contract's event enum and reason codes, no rule names or setup text.
import { heldBrief, killReading, label, type Tone } from "./safety";
import { intentDay, nyTime } from "./ny";
import { freshnessOf, isStale } from "./freshness";
import type { EngineState, KillFile, OrderEvent, OrderFacts, SnapshotRow } from "./types";

export interface Hero {
  word: string;
  tone: Tone;
  line: string;
}

export interface HeroInput {
  snapshot: SnapshotRow | null;
  /** The kill file that covers this engine (safety.ts `killFileOf`); null when the control state could not be read. */
  kill: KillFile | null;
  /** Whether the market is open now by the session calendar; null when not known (taken as open). */
  market?: "open" | "closed" | null;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** What an engine is doing now, in one sentence. A late or missing snapshot is said first; it is never read as "all well". */
/**
 * Whether one position is protected at the broker, by the snapshot's own words: protected needs the flag AND at least
 * one stop id; a flag with no stop to point at is not confirmed. The one reading for every page that says it.
 */
export function protectionOf(p: { protected_at_broker: boolean; stop_order_ids: readonly string[] }): "protected" | "unconfirmed" | "bare" {
  if (!p.protected_at_broker) return "bare";
  return p.stop_order_ids.length === 0 ? "unconfirmed" : "protected";
}

export function hero({ snapshot, kill, market = null }: HeroInput): Hero {
  if (!snapshot) return { word: "No snapshot yet", tone: "neutral", line: "The api holds no snapshot for this engine, so its state is not known." };
  const s: EngineState = snapshot.state;
  const f = freshnessOf({ ageS: snapshot.age_s, stale: snapshot.stale });
  const late = isStale(f);
  // The age itself is on the freshness badge beside this sentence, where the browser keeps it counting.
  const unknownAge = f.state === "unknown";
  const lateNote = !late ? "" : unknownAge ? " The snapshot's age is not known, so this may no longer hold." : " The snapshot is late, so this may no longer hold.";
  const unprotected = s.positions.filter((p) => protectionOf(p) !== "protected");
  if (late) return { word: unknownAge ? "Snapshot age not known" : "Snapshot late", tone: "warn", line: `Last known: ${stateLine(s)}${lateNote}` };
  // Late was said above, so the snapshot here is current.
  const k = killReading(kill, s.kill_state, s.slo.heartbeat_age_s, false);
  if (k.kind === "on") {
    return {
      word: "Kill switch on",
      tone: "bad",
      line: k.unconfirmed ? "No new entries until the owner clears it. Exits are still managed. Execution's newest snapshot does not show it yet." : "No new entries until the owner clears it. Exits are still managed.",
    };
  }
  if (k.kind === "unknown" && s.kill_state > 0) {
    return { word: "Entries off", tone: "bad", line: `Execution reports kill state ${s.kill_state}. The control state could not be read, so whether a kill is set is not known. Exits are still managed.` };
  }
  if (k.kind === "dispute") {
    return { word: `Kill state ${k.snapKill}`, tone: "bad", line: `Execution reports kill state ${k.snapKill}, but the control state shows no kill. Which is right is not known.` };
  }
  if (s.latches.length > 0) return { word: "Stopped by its limits", tone: "bad", line: `A dollar latch holds new entries off (${s.latches.join(", ")}). Open positions are still managed.` };
  if (unprotected.length > 0) return { word: "Position without a stop", tone: "bad", line: `${plural(unprotected.length, "position")} not confirmed as protected at the broker.` };
  if (s.health.status !== "ok") return { word: s.health.status === "down" ? "Down" : "Degraded", tone: s.health.status === "down" ? "bad" : "warn", line: s.health.codes.length ? `Health codes: ${s.health.codes.join(", ")}.` : "The engine reports a problem." };
  // Execution's own hold: below anything that needs the owner, so a standing hold never hides one.
  if (k.kind === "held") return { word: "Entries held", tone: s.armed && market !== "closed" ? "warn" : "neutral", line: heldBrief(k, label(snapshot.engine)) };
  // Execution's pauses (entitlement, a lost page, a stale broker clock): entries are off until their cause clears.
  const paused = [...new Set(s.entries_off_codes ?? [])];
  if (paused.length > 0) {
    const tone = s.armed && market !== "closed" ? "warn" : "neutral";
    // Short: the safety tile beside it says why in full.
    const why = `New entries paused: ${paused.join(", ")}.`;
    if (s.positions.length > 0) return { word: "In a trade, entries held", tone, line: `${plural(s.positions.length, "position")}, all protected at the broker. ${why}` };
    return { word: "Entries held", tone, line: why };
  }
  if (s.positions.length > 0) return { word: "In a trade", tone: "info", line: `${plural(s.positions.length, "position")}, all protected at the broker.${s.working_orders.length ? ` ${plural(s.working_orders.length, "order")} working.` : ""}` };
  if (s.working_orders.length > 0) return { word: "Orders resting", tone: "info", line: `${plural(s.working_orders.length, "order")} working at the broker. Nothing has filled.` };
  if (!s.armed) return { word: "Not armed", tone: "neutral", line: "Trading is off until the owner arms it. Flat." };
  return { word: "Armed, flat", tone: "info", line: "Armed and waiting. No position and no working order." };
}

function stateLine(s: EngineState): string {
  const parts = [s.armed ? "armed" : "not armed", plural(s.positions.length, "position"), plural(s.working_orders.length, "working order")];
  if (s.latches.length > 0) parts.push(`latched (${s.latches.join(", ")})`);
  return `${parts.join(", ")}.`;
}

// ---------------------------------------------------------------- the day timeline, from the order_event contract

const EVENT_WORDS: Readonly<Record<OrderEvent["event"], { words: string; tone: Tone }>> = {
  intent_received: { words: "Intent received", tone: "info" },
  sent: { words: "Order sent", tone: "info" },
  broker_response: { words: "Broker answered", tone: "neutral" },
  fill: { words: "Filled", tone: "good" },
  partial_fill: { words: "Partly filled", tone: "info" },
  cancel_requested: { words: "Cancel requested", tone: "neutral" },
  cancel_confirmed: { words: "Cancel confirmed", tone: "neutral" },
  cancel_refused: { words: "Cancel refused by the broker", tone: "warn" },
  protected: { words: "Protected at the broker", tone: "good" },
  protect_missing: { words: "Protection missing", tone: "bad" },
  rerested: { words: "Stop rested again", tone: "warn" },
  rejected: { words: "Rejected", tone: "bad" },
  pending_unresolved: { words: "Outcome not known yet", tone: "warn" },
  resolved: { words: "Outcome resolved", tone: "good" },
};

export interface TimelineRow {
  id: string;
  time: string;
  words: string;
  tone: Tone;
  code: string | null;
  qty: number | null;
}

export function timeline(events: readonly OrderFacts[], day: string): TimelineRow[] {
  return events
    .filter((e) => intentDay(e.intent_id) === day)
    .slice()
    .sort((a, b) => a.seq - b.seq)
    .map((e) => {
      const w = EVENT_WORDS[e.event];
      return { id: `${e.intent_id}-${e.seq}`, time: nyTime(e.ts), words: w.words, tone: w.tone, code: e.reason_code, qty: e.qty_filled };
    });
}

// ---------------------------------------------------------------- the R ladder of a position

export interface Rung {
  key: string;
  label: string;
  price: number;
  r: number;
  tone: Tone;
}

export interface Ladder {
  /** Entry less its stop (long), or stop less entry (short): the risk of one share or contract. */
  risk: number;
  side: "long" | "short";
  rungs: Rung[];
}

/**
 * The position's levels in R, from its average price and its resting stop (found by the stop order ids the snapshot
 * gives). Null when the stop is not among the working orders: the ladder is not drawn from a guess.
 */
export function ladder(state: EngineState, index: number): Ladder | null {
  const p = state.positions[index];
  if (!p || p.avg_price === null || p.qty === 0) return null;
  const stops = state.working_orders.filter((o) => o.broker_order_id !== null && p.stop_order_ids.includes(o.broker_order_id) && o.stop_price !== null);
  if (stops.length === 0) return null;
  const side = p.qty > 0 ? "long" : "short";
  // The tightest stop is the one that binds.
  const stop = side === "long" ? Math.max(...stops.map((o) => o.stop_price as number)) : Math.min(...stops.map((o) => o.stop_price as number));
  const risk = side === "long" ? p.avg_price - stop : stop - p.avg_price;
  if (!(risk > 0)) return null;
  const dir = side === "long" ? 1 : -1;
  const rungs: Rung[] = [
    { key: "stop", label: "Stop", price: stop, r: -1, tone: "bad" },
    { key: "entry", label: "Entry", price: p.avg_price, r: 0, tone: "neutral" },
    ...[1, 2, 3].map((r) => ({ key: `r${r}`, label: `+${r}R`, price: round(p.avg_price! + dir * risk * r), r, tone: "good" as Tone })),
  ];
  return { risk: round(risk), side, rungs };
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;
