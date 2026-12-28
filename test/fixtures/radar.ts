import { nyInstant } from "../../src/lib/ny.ts";

// Radar editions for the tests. Every name, company, price and sentence is invented; none is a real edition's.

const name = (symbol: string, company: string, price: number, change_pct: number, over: Record<string, unknown> = {}) => ({
  symbol,
  company,
  price,
  change_pct,
  support: Math.round(price * 0.95 * 100) / 100,
  resistance: Math.round(price * 1.04 * 100) / 100,
  stance: "Watch",
  lists: ["FIRST LIST"],
  why: `${company} is an invented company, here to fill a row.`,
  ...over,
});

/** A whole edition for `day`, made at `asOf`; `over` changes or takes away (undefined) its parts. */
export function radarDoc(day: string, asOf: string | null, over: Record<string, unknown> = {}): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify({
      schema: "stocksdelta/radar",
      schema_version: 1,
      run_id: `radar-test-${day}`,
      as_of: asOf,
      edition_date: day,
      title: "The invented morning brief",
      prices_as_of: "Close of the session before, invented",
      report_url: null,
      summary: "An invented summary of an invented morning.\n\nNothing in it is about a real company or a real price.",
      regime: "Invented prices moved a little and invented volume was thin.",
      regime_word: "neutral",
      gauges: [
        { label: "Big index", value: "5,010.25", change: 0.4, change_unit: "pct", better: "up", note: "made up" },
        { label: "Fear gauge", value: "17.30", change: 1.2, change_unit: "pts", better: "down" },
        { label: "Dollar", value: null, change: null },
      ],
      scorecard_session: null,
      scorecard: [
        { list: "FIRST LIST", avg_move_pct: 0.62, benchmark: "BIG", benchmark_move_pct: 0.4, hits: 3, total: 5, hit_label: "rose" },
        { list: "SECOND LIST", avg_move_pct: -0.31, benchmark: "BIG", benchmark_move_pct: 0.4, hits: 1, total: 2, hit_label: "rose" },
      ],
      calendar: [
        { date: day, time_et: "10:00", label: "Invented sentiment survey", kind: "macro", impact: "high" },
        { date: day, time_et: null, label: "MMM reports after the close", kind: "earnings", impact: "medium" },
      ],
      footnote: "Invented for the tests.",
      lists: [
        { name: "FIRST LIST", ibkr_id: "987654", note: "The names an invented routine would look at first.", symbols: ["AAA", "BBB", "MMM"] },
        { name: "SECOND LIST", ibkr_id: null, note: null, symbols: ["CCC", "ZZZ"] },
      ],
      tickers: [
        name("AAA", "Alder Robotics", 102.5, 1.24, { tag: "new", premarket_price: 103.1, support_2: 94, high_52w: 110, off_high_pct: -6.8, ma10: 101, ma20: 99.5, ma40: 97, rs13: 1.1, volume_ratio: 1.3, above_mas: 3, evidence_grade: 2, chart_grade: 1, notes: [{ label: "Results", text: "Invented results beat an invented guess.", source: "Invented wire", date: day, confidence: "Medium" }] }),
        name("BBB", "Birch Freight", 48.12, -0.85),
        name("MMM", "Maple Mills", 20.4, 0, { tag: "risk", why: "Reports today after the close." }),
        name("CCC", "Cedar Bank", 310.07, 2.05, { lists: ["SECOND LIST"], stance: null }),
        { symbol: "ZZZ" },
      ],
      avoid: [{ symbols: "XXX, YYY", price: "under 5", why: "Too thin to trade, in this invented market." }],
      ...over,
    }),
  ) as Record<string, unknown>;
}

/** The api's answer around it (`GET /api/edition/{day}?kind=radar`). */
export const radarAnswer = (day: string, doc: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ kind: "radar", session: day, edition: doc, ...over });

/** 05:36 New York on `day`: when the routine usually makes its edition. */
export const usualTime = (day: string) => new Date(nyInstant(day, 5, 36)).toISOString();
