import { MAX_ASK_USD, STARTING_CAPITAL_USD, EQUITY_FRACTION } from "./capital";
import { beforeClose, EXEC_LIMITS as L } from "./exec-limits";
import { usd, words } from "./format";
import { intentDay, nyTime } from "./ny";
import type { EngineState, OrderEvent, OrderFacts } from "./types";

export { duration } from "./freshness";

// The Options Clone's day, read from what the api actually holds: order events (execution's journal) and the engine's
// snapshot. Candidates and signals are the clone's own decisions and are not sent to the api today; the page says so.

export type Leg = "entry" | "protect" | "exit" | "flatten";
const LEG_OF: Record<string, Leg> = { e: "entry", p: "protect", x: "exit", f: "flatten" };

/** The leg of an order from its client id (`<intent>-e1`, `-p1`, `-x1`, `-f1`; core's `client_order_id`). */
export function legOf(clientOrderId: string | null): Leg | null {
  if (!clientOrderId) return null;
  const m = /-([a-z])\d+$/.exec(clientOrderId);
  return m ? (LEG_OF[m[1]!] ?? null) : null;
}

const pct = (f: number) => `${Math.round(f * 100)}%`;

/**
 * Refusal codes in words. The codes are execution's pre-trade guard (`risk/guard.py`), core's arming checks and the
 * broker's answers; an unknown code is shown as its own words, never hidden.
 */
export const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  SIZE_ZERO: `Too dear to size: at ${usd(STARTING_CAPITAL_USD)} one entry may commit ${pct(EQUITY_FRACTION)} of equity, so one contract must ask ${usd(MAX_ASK_USD)} or less.`,
  NOT_ARMED: "Not armed: no arming was in force.",
  ARM_EXPIRED: "The arming window had ended.",
  ARM_NOT_STARTED: "The arming window had not started.",
  QUOTE_MISSING: "No quote for the contract.",
  QUOTE_STALE: `The quote was too old (over ${L.maxQuoteAgeOptionS} s for an option).`,
  QUOTE_FEED_NOT_ALLOWED: "The quote was not from the SIP or OPRA feed.",
  QUOTE_FUTURE_DATED: "The quote carried a time in the future.",
  QUOTE_BEFORE_OPEN: "The quote was from before the open.",
  QUOTE_NOT_USABLE: "The quote could not be used.",
  QUOTE_CROSSED_OR_LOCKED: "The market was crossed or locked.",
  SPREAD_TOO_WIDE: `The spread was too wide (over ${L.maxSpreadOptionPct}% for an option).`,
  PRICE_COLLAR: `The limit was too far from the mid (over ${L.collarOptionPct}% for an option).`,
  HALTED: "The underlying was halted.",
  MARKET_WIDE_HALT: "A market-wide halt was in force.",
  ACCOUNT_UNREADABLE: "The account could not be read for this order.",
  ACCOUNT_NOT_TRADABLE: "The broker says the account cannot trade.",
  KILL_1: "Kill 1 was on: no entries.",
  KILL_2: "Kill 2 was on: orders cancelled.",
  KILL_3: "Kill 3 was on: flattening.",
  KILL_UNREADABLE: "The kill file could not be read, so it counts as on.",
  LEASE_NOT_HELD: "Execution did not hold the account lease.",
  RECONCILE_UNCLEAN: "The broker reconcile was not clean.",
  BROKER_VIEW_STALE: "Execution's view of the broker was out of date.",
  ENGINE_HEARTBEAT_LOST: "The engine's heartbeat was lost.",
  CALENDAR_NOT_COVERED: "The market calendar did not cover today.",
  CALENDAR_STALE: "The market calendar was not fetched today, so execution would not arm on it.",
  OUTCOME_UNKNOWN: "An earlier order's outcome is still unknown.",
  ALREADY_HELD: "The account already holds this contract.",
  ENTRY_NOT_A_BUY: "An entry must be a buy.",
  ENTRY_WITHOUT_PROTECTION: "The entry came without a protective stop.",
  MARKET_CLOSED: "The market was closed.",
  OUTSIDE_ENTRY_WINDOW: "Outside the entry window.",
  EXPIRY_NO_OPENINGS: `Expiry day: no new openings after ${beforeClose("16:00", L.optionNoOpenBeforeCloseMin)} (earlier on a half day).`,
  ORDER_RATE: "Too many orders in the last minute.",
  AUTO_FIRST_NIGHT_ONE_ENTRY: "Your limit is one buy a night, and the order service counted that night's as used.",
  MAX_POSITIONS: "The most positions at once were already open.",
  CONCENTRATION: "Too much of the gross limit in one name.",
  STOP_NOT_RAISED: "The stop was already at or above the asked level, so it stands.",
  DNE_REFUSED: "The broker refused the do-not-exercise instruction.",
  // Execution #48: a latch file it could not read. A fault in the desk, not a loss limit reached (that is LATCH_<name>).
  LATCH_UNREADABLE: "A latch file could not be read (fault, entries refused).",
};

/**
 * The refusal codes that are a limit doing its job: the owner's arming, kills, budgets and loss latches, the broker's
 * buying power, the entry windows and the quote checks. Exactly the explained refusals of research's registry
 * (quantdesk-research 44cd3db, `explained_refusals`); copied, never read at run time. Every other code, one this
 * console has never seen included, is a fault in the desk and is drawn with the fault icon and word (rule 7).
 */
export const LIMIT_CODES: ReadonlySet<string> = new Set([
  "NOT_ARMED", "ARM_NOT_STARTED", "ARM_EXPIRED", "KILL_2", "KILL_3",
  "SIZE_ZERO", "MAX_POSITIONS", "CONCENTRATION", "MARGIN_DEFICIT", "ALREADY_HELD",
  "LATCH_DAY", "LATCH_WEEK", "LATCH_CORRELATED", "LATCH_STOP_SLIPPAGE", "LATCH_ENGINE", "DISARMED_LATCH",
  "OUTSIDE_ENTRY_WINDOW", "EXPIRY_NO_OPENINGS", "QUOTE_CROSSED_OR_LOCKED", "SPREAD_TOO_WIDE", "PRICE_COLLAR",
]); // prettier-ignore

/** A refusal code that is not an explained limit, or no code at all, is a fault: never read as a limit on a guess. */
export function isFault(code: string | null): boolean {
  return code === null || !LIMIT_CODES.has(code);
}

/**
 * The one buy of an automatic night. Research explains it only after an earlier entry of that night (QD-DEC-0007),
 * since the order service sends the same code when it cannot read its own trade files. So it is not in `LIMIT_CODES`.
 */
const NIGHT_LIMIT = "AUTO_FIRST_NIGHT_ONE_ENTRY";
/** Why that code is a fault here. The limit is one for all traders, and this list is of one. */
const NO_BUY_SEEN = "No earlier buy by this trader is on file here: another trader may have bought first, or the order service could not read its own records.";

/** Whether a buy order of another request went out before `e`: without one on file, the night's limit is not shown to be reached. */
const buyBefore = (rows: readonly OrderFacts[], e: OrderFacts) => rows.some((x) => x.event === "sent" && legOf(x.client_order_id) === "entry" && x.intent_id !== e.intent_id && Date.parse(x.ts) < Date.parse(e.ts));

export function refusalWords(code: string | null): string {
  if (!code) return "No reason code was given.";
  if (REFUSAL_WORDS[code]) return REFUSAL_WORDS[code]!;
  if (code.startsWith("LATCH_")) return `A dollar latch was on (${words(code.slice(6))}).`;
  return `${words(code)} (no plain sentence for this code yet).`;
}

export interface Refusal {
  id: string;
  time: string;
  leg: Leg | null;
  code: string | null;
  /** Every code of the refusal, in execution's order (core 0.4.0 `reason_codes`; `[reason_code]` for an @1 event). */
  codes: string[];
  /** Each code in words, joined: the first one's is first. */
  words: string;
  /** Any of its codes is not an explained limit (or it has none): a fault in the desk, shown with the fault icon and word. */
  fault: boolean;
  /** No fault, and the night's one buy is among its codes: the owner's limit. Which night it was is not known here, so it is no all-clear. */
  nightLimit: boolean;
}

/** The codes of a refusal: `reason_codes` when execution sent them, else `reason_code` alone; empty when neither. */
export function codesOf(e: Pick<OrderFacts, "reason_code" | "reason_codes">): string[] {
  if (Array.isArray(e.reason_codes) && e.reason_codes.length > 0) return [...e.reason_codes];
  return e.reason_code ? [e.reason_code] : [];
}

/** The leg of an event: from its client id, or the protective stop for a fill of a broker-made OTO stop leg. */
export function legOfEvent(e: Pick<OrderFacts, "client_order_id" | "stop_leg">): Leg | null {
  return legOf(e.client_order_id) ?? (e.stop_leg === true ? "protect" : null);
}

export interface Funnel {
  /** Intents the engine sent today (each is a decision to enter or to act on a position). */
  intents: number;
  /** Entry orders that reached the broker. */
  entriesSent: number;
  /** Entries with a fill. */
  entriesFilled: number;
  refusals: Refusal[];
}

const todays = <T extends OrderFacts>(events: readonly T[], day: string) => events.filter((e) => intentDay(e.intent_id) === day);

export function funnel(events: readonly OrderFacts[], day: string): Funnel {
  const ev = todays(events, day);
  const ids = (pred: (e: OrderFacts) => boolean) => new Set(ev.filter(pred).map((e) => e.intent_id)).size;
  return {
    intents: ids((e) => e.event === "intent_received"),
    entriesSent: ids((e) => e.event === "sent" && legOf(e.client_order_id) === "entry"),
    entriesFilled: ids((e) => (e.event === "fill" || e.event === "partial_fill") && legOf(e.client_order_id) === "entry"),
    refusals: ev
      .filter((e) => e.event === "rejected")
      .sort((a, b) => a.seq - b.seq)
      .map((e) => {
        const codes = codesOf(e);
        const limitReached = codes.includes(NIGHT_LIMIT) && buyBefore(ev, e);
        const fault = codes.length === 0 || codes.some((c) => isFault(c) && !(c === NIGHT_LIMIT && limitReached));
        return {
          id: `${e.intent_id}-${e.seq}`,
          time: nyTime(e.ts),
          leg: legOf(e.client_order_id),
          code: codes[0] ?? null,
          codes,
          words: codes.length === 0 ? refusalWords(null) : [...codes.map(refusalWords), ...(codes.includes(NIGHT_LIMIT) && !limitReached ? [NO_BUY_SEEN] : [])].join(" "),
          fault,
          nightLimit: limitReached && !fault,
        };
      }),
  };
}

export interface FillRow {
  id: string;
  time: string;
  leg: Leg | null;
  qty: number | null;
  price: number | null;
  partial: boolean;
}

/**
 * Today's fills, oldest first. A fill event carries the order's running quantity and average price. A fill of a
 * broker-made OTO stop leg (no client order id of ours) is the trade's stop fill: leg "protect".
 */
export function fillsToday(events: readonly OrderFacts[], day: string): FillRow[] {
  return todays(events, day)
    .filter((e) => e.event === "fill" || e.event === "partial_fill")
    .sort((a, b) => a.seq - b.seq)
    .map((e) => ({ id: `${e.intent_id}-${e.seq}`, time: nyTime(e.ts), leg: legOfEvent(e), qty: e.qty_filled, price: e.avg_price, partial: e.event === "partial_fill" }));
}

/** The expiry date inside an OCC code (`ROOT` + YYMMDD + C/P + strike), as YYYY-MM-DD, or null. */
export function occExpiry(occ: string | null): string | null {
  const m = occ ? /^[A-Z]{1,6}(\d{2})(\d{2})(\d{2})[CP]\d{8}$/.exec(occ) : null;
  return m ? `20${m[1]}-${m[2]}-${m[3]}` : null;
}

export interface ExpiryRule {
  /** New York time, "HH:MM", worked out from today's close; null when the close is not known. */
  at: string | null;
  minutesBeforeClose: number;
  words: string;
  short: string;
}

/**
 * Execution's expiry-day rules (`risk/limits.py`, H8 and E9), measured back from the session's close (`close`, New York
 * "HH:MM"): 14:30, 14:45 and 14:55 for a 16:00 close, 11:30, 11:45 and 11:55 for a 13:00 one. With no close known the
 * rules carry no time: a full day is never assumed (rule 7).
 */
export function expiryRules(close: string | null): ExpiryRule[] {
  const rule = (minutesBeforeClose: number, short: string, words: string): ExpiryRule => ({ at: close === null ? null : beforeClose(close, minutesBeforeClose), minutesBeforeClose, words, short });
  return [
    rule(L.optionNoOpenBeforeCloseMin, "No new openings", "No new openings in a contract that expires today."),
    rule(L.optionFlatBeforeCloseMin, "Flattened", "Every contract expiring today is flattened from then on."),
    rule(L.optionDneBeforeCloseMin, "Do-not-exercise sent", "Do-not-exercise is sent on anything still held."),
  ];
}

export interface PositionFacts {
  /** The tightest resting stop among the position's stop orders, or null when none is among the working orders. */
  stop: number | null;
  /** When the entry first filled, from the order events of the intent that owns this position's stop. */
  enteredAt: string | null;
  /** Seconds since then, at `nowMs`. */
  inTradeS: number | null;
  /** (entry − stop) × 100 for one contract, or × 1 for a share: the dollars at risk to the stop. */
  riskUsd: number | null;
  expiry: string | null;
  /** Execution's mark: the last quote it used for this position (mid), and when that quote was stamped. */
  mark: number | null;
  markAt: string | null;
  /** (mark − entry) × qty × 100 (or × 1): open profit or loss at the mark. */
  openPnlUsd: number | null;
  /** Open P&L in units of the risk to the current stop. Null when either is unknown. */
  rNow: number | null;
}

export function positionFacts(state: EngineState, index: number, events: readonly OrderEvent[], nowMs: number): PositionFacts {
  const p = state.positions[index];
  if (!p) return { stop: null, enteredAt: null, inTradeS: null, riskUsd: null, expiry: null, mark: null, markAt: null, openPnlUsd: null, rNow: null };
  const stops = state.working_orders.filter((o) => o.broker_order_id !== null && p.stop_order_ids.includes(o.broker_order_id) && o.stop_price !== null).map((o) => o.stop_price as number);
  const long = p.qty > 0;
  const stop = stops.length ? (long ? Math.max(...stops) : Math.min(...stops)) : null;
  // The stop's broker id ties the position to its intent; the intent's first entry fill is when the trade began.
  const intents = new Set(events.filter((e) => e.broker_order_id !== null && p.stop_order_ids.includes(e.broker_order_id)).map((e) => e.intent_id));
  const entryFills = events.filter((e) => intents.has(e.intent_id) && (e.event === "fill" || e.event === "partial_fill") && legOf(e.client_order_id) === "entry").map((e) => Date.parse(e.ts)).filter(Number.isFinite);
  const first = entryFills.length ? Math.min(...entryFills) : null;
  const mult = p.asset_class === "option" ? 100 : 1;
  const risk = stop !== null && p.avg_price !== null ? (long ? p.avg_price - stop : stop - p.avg_price) * Math.abs(p.qty) * mult : null;
  const riskUsd = risk !== null && risk > 0 ? Math.round(risk * 100) / 100 : null;
  const mark = typeof p.mark_price === "number" ? p.mark_price : null;
  const pnl = mark !== null && p.avg_price !== null ? (long ? mark - p.avg_price : p.avg_price - mark) * Math.abs(p.qty) * mult : null;
  const openPnlUsd = pnl === null ? null : Math.round(pnl * 100) / 100;
  return {
    stop,
    enteredAt: first === null ? null : new Date(first).toISOString(),
    inTradeS: first === null ? null : Math.max(0, Math.round((nowMs - first) / 1000)),
    riskUsd,
    expiry: occExpiry(p.occ),
    mark,
    markAt: mark !== null && typeof p.mark_at === "string" ? p.mark_at : null,
    openPnlUsd,
    rNow: openPnlUsd !== null && riskUsd !== null ? Math.round((openPnlUsd / riskUsd) * 100) / 100 : null,
  };
}
