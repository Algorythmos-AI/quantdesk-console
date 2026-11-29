import type { BookedTrade } from "./types";
import type { RTrade } from "./r-curve";
import { nyDate } from "./ny";

/**
 * The api's booked trades (`GET /trades`) as the R curve's input. Every trade the api lists is booked: it is closed and
 * priced against its intent's risk. A trade with no R (no risk on its intent) is left to the curve to skip, never
 * counted as zero. The symbol never reaches this far (`parseTrades` drops it), and the day is New York's.
 * Oldest first, as the curve runs forward in time.
 */
export function tradesFromApi(trades: readonly BookedTrade[]): RTrade[] {
  return [...trades]
    .sort((a, b) => (a.closedAt < b.closedAt ? -1 : a.closedAt > b.closedAt ? 1 : 0))
    .map((t) => ({ day: nyDate(Date.parse(t.closedAt)), r: t.r, booked: true }));
}
