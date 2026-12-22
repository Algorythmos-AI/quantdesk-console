import type { BookedTrade } from "./types";
import type { RTrade } from "./r-curve";
import { nyDate } from "./ny";

/**
 * The api's booked trades (`GET /trades`) as the R curve's input. Every trade the api lists is booked: it is closed and
 * priced against its intent's risk. A trade with no R (no risk on its intent) is left to the curve to skip, never
 * counted as zero. The symbol is left behind here (an `RTrade` has none), so no chart can draw it; the day is New York's.
 * Oldest first, as the curve runs forward in time.
 */
export function tradesFromApi(trades: readonly BookedTrade[]): RTrade[] {
  return [...trades]
    .sort((a, b) => (a.closedAt < b.closedAt ? -1 : a.closedAt > b.closedAt ? 1 : 0))
    .map((t) => ({ day: nyDate(Date.parse(t.closedAt)), r: t.r, booked: true }));
}

/** How many of the newest booked trades the blotter lists; the line above it says when there are more. */
export const BLOTTER_ROWS = 100;

/** A booked trade's kind and direction in words; a field the api did not send readably is null, drawn as a dash. */
export function kindWord(t: Pick<BookedTrade, "assetClass">): string | null {
  return t.assetClass === "option" ? "Option" : t.assetClass === "stock" ? "Stock" : null;
}
export function sideWord(t: Pick<BookedTrade, "side">): string | null {
  return t.side === "buy" ? "Long" : t.side === "sell" ? "Short" : null;
}
/** The result as a word, from the dollars the api booked (to the cent). */
export function resultWord(t: Pick<BookedTrade, "realisedUsd">): "Won" | "Lost" | "Flat" {
  const c = Math.round(t.realisedUsd * 100);
  return c > 0 ? "Won" : c < 0 ? "Lost" : "Flat";
}
/** The blotter's rows: newest close first, and no more than `BLOTTER_ROWS`. */
export function blotterRows(trades: readonly BookedTrade[]): BookedTrade[] {
  return [...trades].sort((a, b) => Date.parse(b.closedAt) - Date.parse(a.closedAt)).slice(0, BLOTTER_ROWS);
}
