import { words } from "./format";
import { nyDate } from "./ny";
import { rCurve, type RCurve } from "./r-curve";
import { TRADES_LIMIT } from "./reads";
import type { BookedTrade, TradesView } from "./types";

const sum = (xs: readonly number[]): number => xs.reduce((a, x) => a + x, 0);

/** The least number of closed trades to start judging a trader on. Under it, luck and skill cannot be told apart. */
export const TRADES_TO_JUDGE = 30;

/**
 * `incomplete`: the list may not hold every closed trade, so no verdict. `early`: under `TRADES_TO_JUDGE`.
 * `one_trade`: it made money, and without its best trade it did not.
 */
export type ScoreVerdict = "incomplete" | "early" | "losing" | "even" | "one_trade" | "making";

/** One trader's closed trades of the period read, in dollars before fees. A figure with nothing to divide by is null. */
export interface Score {
  engine: string;
  n: number;
  /** New York days on which at least one trade closed: not the days it was on. */
  days: number;
  first: string;
  last: string;
  usd: number;
  avg: number;
  won: number;
  lost: number;
  flat: number;
  avgWin: number | null;
  /** Below zero, as the losses are. */
  avgLoss: number | null;
  /** Dollars won for each dollar lost; null where nothing was lost. */
  profitFactor: number | null;
  /** The deepest drop from the highest running total so far (the start counts as zero), as a positive figure. */
  worstFall: number;
  withoutBest: number;
  /** The running total. The curve's own code adds whatever unit it is given: these are dollars, not R. */
  running: RCurve;
  /** The api's answer was as long as it may be, so older trades may be missing from it. */
  full: boolean;
  /** How the trades ended, the most frequent first and "Not known" last. */
  endings: Group[];
  /** The same by the setup each was bought for, as the bot names it. */
  setups: Group[];
  entryCost: EntryCost | null;
  verdict: ScoreVerdict;
}
export interface Group {
  name: string;
  n: number;
  usd: number;
}
/** What buying cost over the quote it was decided on, in dollars a trade (below zero: it paid less), over the `n` trades that say both. */
export interface EntryCost {
  usd: number;
  n: number;
}

const NOT_KNOWN = "Not known";
export function endingName(t: BookedTrade): string {
  switch (t.endedBy) {
    case "stop":
      return "The stop order sold it";
    case "bot":
      return t.exitReason ? `The bot sold it, in its words: ${words(t.exitReason)}` : "The bot sold it, no reason on file";
    case "order_service":
      return "Closed by the order service";
    case "mixed":
      return "More than one way";
    default:
      return NOT_KNOWN;
  }
}
/** The setup's name is only ever the bot's own code, read from the data: no name or explanation of one stands in this code. */
export function setupName(t: BookedTrade): string {
  // One trader writes ENTRY_ before the setup, another the setup alone; ENTRY by itself names none.
  const code = (t.entryReason ?? "").replace(/^ENTRY(_|$)/, "");
  const w = words(code).trim();
  return w ? w[0]!.toUpperCase() + w.slice(1) : NOT_KNOWN;
}
function groupsOf(trades: readonly BookedTrade[], nameOf: (t: BookedTrade) => string): Group[] {
  const by = new Map<string, { n: number; cents: number }>();
  for (const t of trades) {
    const e = by.get(nameOf(t)) ?? { n: 0, cents: 0 };
    by.set(nameOf(t), { n: e.n + 1, cents: e.cents + Math.round(t.realisedUsd * 100) });
  }
  return [...by]
    .map(([name, e]) => ({ name, n: e.n, usd: e.cents / 100 }))
    .sort((a, b) => Number(a.name === NOT_KNOWN) - Number(b.name === NOT_KNOWN) || b.n - a.n || (a.name < b.name ? -1 : 1));
}
function entryCostOf(trades: readonly BookedTrade[]): EntryCost | null {
  const cents: number[] = [];
  for (const t of trades) {
    if (t.entrySeen == null || t.entryAvg === null || t.qty === null || t.side === null || t.assetClass === null) continue;
    const over = (t.entryAvg - t.entrySeen) * (t.side === "buy" ? 1 : -1);
    cents.push(Math.round(over * t.qty * (t.assetClass === "option" ? 100 : 1) * 100));
  }
  return cents.length > 0 ? { usd: sum(cents) / cents.length / 100, n: cents.length } : null;
}

function scoreOf(engine: string, trades: readonly BookedTrade[], whole: boolean, full: boolean): Score {
  const ordered = [...trades].sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt) || (a.intentId < b.intentId ? -1 : 1));
  const days = ordered.map((t) => nyDate(Date.parse(t.closedAt)));
  const cents = ordered.map((t) => Math.round(t.realisedUsd * 100));
  const wins = cents.filter((c) => c > 0);
  const losses = cents.filter((c) => c < 0);
  const n = cents.length;
  const total = sum(cents);
  const withoutBest = total - Math.max(...cents);
  const running = rCurve(ordered.map((_, i) => ({ day: days[i]!, r: cents[i]! / 100 })));
  const verdict: ScoreVerdict = !whole ? "incomplete" : n < TRADES_TO_JUDGE ? "early" : total < 0 ? "losing" : total === 0 ? "even" : withoutBest <= 0 ? "one_trade" : "making";
  return {
    engine,
    full,
    n,
    days: new Set(days).size,
    first: days[0]!,
    last: days.at(-1)!,
    usd: total / 100,
    avg: total / n / 100,
    won: wins.length,
    lost: losses.length,
    flat: n - wins.length - losses.length,
    avgWin: wins.length > 0 ? sum(wins) / wins.length / 100 : null,
    avgLoss: losses.length > 0 ? sum(losses) / losses.length / 100 : null,
    profitFactor: losses.length > 0 ? sum(wins) / -sum(losses) : null,
    worstFall: Math.abs(running.maxDd),
    withoutBest: withoutBest / 100,
    running,
    endings: groupsOf(ordered, endingName),
    setups: groupsOf(ordered, setupName),
    entryCost: entryCostOf(ordered),
    verdict,
  };
}

/**
 * A scorecard for each trader with a closed trade in the answer, by name. A closed trade without a price, or a row that
 * cannot be read, may be any trader's, so it takes the verdict from every one of them. So does a trade still open by the
 * records: an option that expired worthless has no sale on record and stays there, and it is a whole loss.
 */
export function scorecards(view: TradesView): Score[] {
  const full = view.trades.length + view.skipped >= TRADES_LIMIT;
  const whole = view.open === 0 && view.unpriced === 0 && view.skipped === 0 && !full;
  const by = new Map<string, BookedTrade[]>();
  for (const t of view.trades) by.set(t.engine, [...(by.get(t.engine) ?? []), t]);
  return [...by.keys()].sort().map((e) => scoreOf(e, by.get(e)!, whole, full));
}
