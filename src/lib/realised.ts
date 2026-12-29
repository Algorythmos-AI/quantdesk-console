import { nyDate } from "./ny";
import type { BookedTrade } from "./types";

/**
 * Dollars made or lost on booked trades over a span of New York days. This is the api's sum over closed and priced
 * trades (`GET /trades`): it is not the figure execution stops entries on, which is the broker's own equity change
 * and counts open positions and fees. Every place that draws it says so.
 */
export interface RealisedSpan {
  /** The first New York day of the span, YYYY-MM-DD. */
  from: string;
  usd: number;
  trades: number;
  won: number;
  lost: number;
}
export interface Realised {
  /** The New York day of the draw. */
  day: string;
  today: RealisedSpan;
  /** The week execution counts: Monday to Sunday of the New York day (the ISO week). */
  week: RealisedSpan;
}

/** The Monday of the ISO week a New York day falls in, YYYY-MM-DD. Counted on the calendar, never in 24-hour blocks. */
export function nyWeekStart(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const noon = new Date(Date.UTC(y!, m! - 1, d!, 12));
  const sinceMonday = (noon.getUTCDay() + 6) % 7;
  return new Date(noon.getTime() - sinceMonday * 86_400_000).toISOString().slice(0, 10);
}

function span(trades: readonly BookedTrade[], from: string, to: string): RealisedSpan {
  let cents = 0;
  let n = 0;
  let won = 0;
  let lost = 0;
  for (const t of trades) {
    const day = nyDate(Date.parse(t.closedAt));
    if (day < from || day > to) continue;
    const c = Math.round(t.realisedUsd * 100);
    cents += c;
    n += 1;
    if (c > 0) won += 1;
    else if (c < 0) lost += 1;
  }
  return { from, usd: cents / 100, trades: n, won, lost };
}

/** Booked trades closed on the New York day of `nowMs`, and in its ISO week up to that day. Summed in cents. */
export function realisedOf(trades: readonly BookedTrade[], nowMs: number): Realised {
  return realisedOn(trades, nyDate(nowMs));
}
/** The same for a New York day that is given: `today` is that day, and `week` its ISO week up to it. */
export function realisedOn(trades: readonly BookedTrade[], day: string): Realised {
  return { day, today: span(trades, day, day), week: span(trades, nyWeekStart(day), day) };
}

/** A span's figure in words: the sign is a word, so a gain and a loss are never told apart by colour or a dash alone. */
export function realisedWord(s: RealisedSpan): "No trade closed" | "Made" | "Lost" | "Flat" {
  if (s.trades === 0) return "No trade closed";
  return s.usd > 0 ? "Made" : s.usd < 0 ? "Lost" : "Flat";
}

/**
 * Whether closed trades alone have lost a limit or more. True is a fact worth saying; false is never "room left":
 * open positions and fees are not in the sum, so execution may have reached the limit already.
 */
export function atOrPast(s: RealisedSpan, limitUsd: number): boolean {
  return s.usd < 0 && Math.round(-s.usd * 100) >= Math.round(limitUsd * 100);
}
