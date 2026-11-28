// Ported from trading-lab-research@96b66c09 dashboard/src/lib/select-shadow.ts (progressView, CheckMark, ProgressView); changes: the marks come from an engine's own order events (every entry that filled reached "protected", nothing left unresolved), and the count needed is the plan's go-live gate of 10 sessions.
import { intentDay } from "./ny";
import type { OrderEvent } from "./types";

/** Sessions with a clean protection record the go-live gate needs (plan, P5). */
export const CLEAN_NEEDED = 10;

export type Mark = "clean" | "not_clean";

export interface ProgressView {
  clean: number;
  needed: number;
  /** The recent sessions, oldest first. */
  marks: { session: string; mark: Mark; reasons: string[] }[];
}

const NOT_CLEAN_WORDS: Record<string, string> = {
  unprotected_fill: "a filled entry never reached protected",
  protect_missing: "protection was missing",
  pending_unresolved: "an order's outcome was left unresolved",
  rejected: "an order was rejected",
};
export const notCleanWords = (code: string): string => NOT_CLEAN_WORDS[code] ?? code;

/**
 * The record of each session in `events`. Clean means: every intent whose entry leg filled also reached `protected`, and no
 * intent logged `protect_missing`, `rejected`, or a `pending_unresolved` that never `resolved`. The reconcile and
 * latch parts of the gate are not in the order events and are not judged here. `truncated`: the events were cut at the api's
 * page limit, so the oldest session is dropped.
 */
export function progressView(events: readonly OrderEvent[], needed = CLEAN_NEEDED, truncated = false): ProgressView {
  const bySession = new Map<string, Map<string, Set<string>>>();
  for (const e of events) {
    const day = intentDay(e.intent_id);
    if (day === null) continue;
    const intents = bySession.get(day) ?? new Map<string, Set<string>>();
    const seen = intents.get(e.intent_id) ?? new Set<string>();
    seen.add(e.event);
    // Only an entry leg (`-e<n>`) needs protection: an exit or a flatten that fills is not an unprotected entry.
    if ((e.event === "fill" || e.event === "partial_fill") && /-e\d{1,3}$/.test(e.client_order_id ?? "")) seen.add("entry_fill");
    intents.set(e.intent_id, seen);
    bySession.set(day, intents);
  }
  const marks: ProgressView["marks"] = [...bySession.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([session, intents]) => {
      const reasons = new Set<string>();
      for (const seen of intents.values()) {
        if (seen.has("entry_fill") && !seen.has("protected")) reasons.add("unprotected_fill");
        if (seen.has("protect_missing")) reasons.add("protect_missing");
        if (seen.has("rejected")) reasons.add("rejected");
        if (seen.has("pending_unresolved") && !seen.has("resolved")) reasons.add("pending_unresolved");
      }
      return { session, mark: reasons.size === 0 ? ("clean" as const) : ("not_clean" as const), reasons: [...reasons].sort() };
    });
  // The list was cut at its limit: its oldest session is only partly there and could read clean by accident, so it is dropped.
  if (truncated) marks.shift();
  // A run counts only back from the newest session: one not-clean session starts the count again.
  let clean = 0;
  for (let i = marks.length - 1; i >= 0 && marks[i]!.mark === "clean"; i--) clean += 1;
  return { clean, needed, marks };
}
