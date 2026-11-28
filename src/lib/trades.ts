import type { Report } from "./types";
import type { RTrade } from "./r-curve";

/**
 * The one place the console learns a trade's R and whether it is booked. quantdesk-api serves no per-trade read yet;
 * the nearest is a drift report, whose rows are decisions. A row counts as a trade when its values carry a numeric
 * `live_r`; `booked` is 1 or 0 (a row with no `booked` is not assumed booked). Every other row is ignored, and a
 * report with none yields none: the page then says "not reported" instead of drawing anything.
 *
 * Rows are keyed by an opaque decision id and the day is the report's session: no symbol is read or kept.
 */
export function tradesFromDrift(reports: readonly Report[]): RTrade[] {
  const out: RTrade[] = [];
  for (const rep of [...reports].sort((a, b) => (a.session < b.session ? -1 : a.session > b.session ? 1 : 0))) {
    for (const row of rep.rows) {
      const r = row.values.live_r;
      if (typeof r !== "number" || !Number.isFinite(r)) continue;
      out.push({ day: rep.session, r, booked: row.values.booked === 1 });
    }
  }
  return out;
}
