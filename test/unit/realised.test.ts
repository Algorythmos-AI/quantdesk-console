import { describe, expect, it } from "vitest";
import { usdSigned } from "@/lib/format";
import { parseTrades } from "@/lib/reads";
import { atOrPast, nyWeekStart, realisedOf, realisedWord } from "@/lib/realised";
import { BLOTTER_ROWS, blotterRows, kindWord, resultWord, sideWord } from "@/lib/trades";
import type { BookedTrade } from "@/lib/types";

const trade = (closedAt: string, realisedUsd: number, over: Partial<BookedTrade> = {}): BookedTrade => ({ intentId: `qd-x-${closedAt}-${realisedUsd}`, engine: "options_clone", r: null, realisedUsd, closedAt, symbol: "SPY", assetClass: "option", side: "buy", qty: 1, entryAvg: 0.75, exitAvg: 0.55, ...over });
const row = (over: Record<string, unknown> = {}) => ({ intent_id: "qd-options_clone-20261223-00000000000000aa", engine: "options_clone", asset_class: "option", symbol: "SPY", side: "buy", qty: 1, entry_avg: 0.75, exit_avg: 0.55, realised_usd: -20, max_loss_usd: 20, r: -1, closed_at: "2026-12-23T15:00:00Z", ...over });

// Wednesday 23 Dec 2026, 11:00 in New York (16:00 UTC).
const NOW = Date.UTC(2026, 11, 23, 16, 0, 0);

describe("dollars made or lost on closed trades", () => {
  it("takes the week execution counts: Monday to Sunday of the New York day", () => {
    expect(nyWeekStart("2026-12-23")).toBe("2026-12-21");
    expect(nyWeekStart("2026-12-21")).toBe("2026-12-21");
    expect(nyWeekStart("2026-12-27")).toBe("2026-12-21"); // a Sunday belongs to the week before it
    expect(nyWeekStart("2027-01-01")).toBe("2026-12-28"); // across a year's end
    expect(nyWeekStart("2026-03-09")).toBe("2026-03-09"); // the Monday after a clock change
  });
  it("sums today and the week on New York days, to the cent", () => {
    const r = realisedOf(
      [
        trade("2026-12-23T15:00:00Z", -20),
        trade("2026-12-23T14:45:00Z", 2.25),
        trade("2026-12-22T20:00:00Z", 0.1),
        trade("2026-12-22T19:00:00Z", 0.2),
        trade("2026-12-21T04:30:00Z", 5), // Sunday 23:30 in New York: last week
        trade("2026-12-18T20:00:00Z", 9),
      ],
      NOW,
    );
    expect(r.day).toBe("2026-12-23");
    expect(r.today).toEqual({ from: "2026-12-23", usd: -17.75, trades: 2, won: 1, lost: 1 });
    expect(r.week).toEqual({ from: "2026-12-21", usd: -17.45, trades: 4, won: 3, lost: 1 });
  });
  it("counts a close late in the New York evening on that day, though UTC has moved on", () => {
    const r = realisedOf([trade("2026-12-24T01:30:00Z", -1)], Date.UTC(2026, 11, 24, 2, 0, 0)); // 21:00 New York on the 23rd
    expect(r.day).toBe("2026-12-23");
    expect(r.today.trades).toBe(1);
  });
  it("says the figure in words, and says nothing when no trade closed", () => {
    const none = realisedOf([], NOW);
    expect(realisedWord(none.today)).toBe("No trade closed");
    expect(realisedWord(realisedOf([trade("2026-12-23T15:00:00Z", 1)], NOW).today)).toBe("Made");
    expect(realisedWord(realisedOf([trade("2026-12-23T15:00:00Z", -1)], NOW).today)).toBe("Lost");
    expect(realisedWord(realisedOf([trade("2026-12-23T15:00:00Z", 1), trade("2026-12-23T15:01:00Z", -1)], NOW).today)).toBe("Flat");
  });
  it("says a limit is reached on closed trades alone only when it is, and never from a gain", () => {
    const lost = realisedOf([trade("2026-12-23T15:00:00Z", -15)], NOW).today;
    expect(atOrPast(lost, 15)).toBe(true);
    expect(atOrPast(lost, 15.01)).toBe(false);
    expect(atOrPast(realisedOf([trade("2026-12-23T15:00:00Z", 40)], NOW).today, 15)).toBe(false);
    expect(atOrPast(realisedOf([], NOW).today, 0)).toBe(false);
  });
});

describe("the trades answer", () => {
  it("keeps the blotter's columns, the symbol among them", () => {
    const p = parseTrades({ trades: [row()], open: 0, unpriced: 0 })!;
    expect(p.trades[0]).toMatchObject({ symbol: "SPY", assetClass: "option", side: "buy", qty: 1, entryAvg: 0.75, exitAvg: 0.55, realisedUsd: -20, r: -1 });
    expect(p.skipped).toBe(0);
  });
  it("keeps a trade whose blotter column does not fit: the column is a dash, the dollars still count", () => {
    const p = parseTrades({ trades: [row({ symbol: "spy 600C <b>", qty: "one", side: "hold", asset_class: "future", entry_avg: null, exit_avg: 0 })], open: 0, unpriced: 0 })!;
    expect(p.trades).toHaveLength(1);
    expect(p.trades[0]).toMatchObject({ symbol: null, assetClass: null, side: null, qty: null, entryAvg: null, exitAvg: null, realisedUsd: -20 });
    expect(p.skipped).toBe(0);
  });
  it("counts a row with no dollars or no readable close time as skipped, never drops it unseen", () => {
    const p = parseTrades({ trades: [row(), row({ realised_usd: null }), row({ closed_at: "soon" }), "x"], open: 0, unpriced: 0 })!;
    expect(p.trades).toHaveLength(1);
    expect(p.skipped).toBe(3);
  });
});

describe("the blotter", () => {
  it("lists newest close first and no more than its limit", () => {
    const many = Array.from({ length: BLOTTER_ROWS + 5 }, (_, i) => trade(new Date(NOW - i * 60_000).toISOString(), i));
    const rows = blotterRows([...many].reverse());
    expect(rows).toHaveLength(BLOTTER_ROWS);
    expect(rows[0]!.realisedUsd).toBe(0);
    expect(rows[BLOTTER_ROWS - 1]!.realisedUsd).toBe(BLOTTER_ROWS - 1);
  });
  it("says kind, side and result in words, and nothing for what was not sent", () => {
    expect(kindWord({ assetClass: "option" })).toBe("Option");
    expect(kindWord({ assetClass: "stock" })).toBe("Stock");
    expect(kindWord({ assetClass: null })).toBeNull();
    expect(sideWord({ side: "buy" })).toBe("Long");
    expect(sideWord({ side: "sell" })).toBe("Short");
    expect(sideWord({ side: null })).toBeNull();
    expect(resultWord({ realisedUsd: 0.01 })).toBe("Won");
    expect(resultWord({ realisedUsd: -0.01 })).toBe("Lost");
    expect(resultWord({ realisedUsd: 0.004 })).toBe("Flat");
  });
  it("writes a gain and a loss with their sign, and nothing with none", () => {
    expect(usdSigned(2.25)).toBe("+US$2.25");
    expect(usdSigned(-20)).toBe("−US$20.00");
    expect(usdSigned(-0.004)).toBe("US$0.00");
    expect(usdSigned(null)).toBe("—");
  });
});
