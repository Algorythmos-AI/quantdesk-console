import { nyDate } from "./ny";
import { rCurve, type RCurve } from "./r-curve";
import { TRADES_LIMIT } from "./reads";
import type { BookedTrade, TradesView } from "./types";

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
  verdict: ScoreVerdict;
}

const sum = (xs: readonly number[]): number => xs.reduce((a, x) => a + x, 0);

function scoreOf(engine: string, trades: readonly BookedTrade[], whole: boolean): Score {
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
    verdict,
  };
}

/**
 * A scorecard for each trader with a closed trade in the answer, by name. A closed trade without a price, or a row that
 * cannot be read, may be any trader's, so it takes the verdict from every one of them.
 */
export function scorecards(view: TradesView): Score[] {
  const whole = view.unpriced === 0 && view.skipped === 0 && view.trades.length + view.skipped < TRADES_LIMIT;
  const by = new Map<string, BookedTrade[]>();
  for (const t of view.trades) by.set(t.engine, [...(by.get(t.engine) ?? []), t]);
  return [...by.keys()].sort().map((e) => scoreOf(e, by.get(e)!, whole));
}
