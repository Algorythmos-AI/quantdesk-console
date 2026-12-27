import { describe, expect, it } from "vitest";
import { scorecards, TRADES_TO_JUDGE, type Score } from "@/lib/scorecard";
import { TRADES_LIMIT } from "@/lib/reads";
import type { BookedTrade, TradesView } from "@/lib/types";

const DAY = 86_400_000;
const T0 = Date.parse("2026-10-01T15:00:00Z");
const trade = (i: number, usd: number, over: Partial<BookedTrade> = {}): BookedTrade => ({
  intentId: `t${String(i).padStart(4, "0")}`, engine: "options_clone", r: null, realisedUsd: usd, closedAt: new Date(T0 + i * DAY).toISOString(),
  symbol: "AAA", assetClass: "option", side: "buy", qty: 1, entryAvg: 1, exitAvg: 1, ...over,
});
const view = (trades: BookedTrade[], over: Partial<TradesView> = {}): TradesView => ({ trades, open: 0, unpriced: 0, skipped: 0, ...over });
const one = (usds: number[], over: Partial<TradesView> = {}): Score => scorecards(view(usds.map((u, i) => trade(i, u)), over))[0]!;
const many = (n: number, usd: (i: number) => number) => Array.from({ length: n }, (_, i) => usd(i));

describe("the scorecard's figures", () => {
  it("adds up in cents, and counts wins, losses and flat trades apart", () => {
    const s = one([0.1, 0.2, -0.3, 0, 10]);
    expect(s).toMatchObject({ n: 5, usd: 10, won: 3, lost: 1, flat: 1, avgLoss: -0.3, withoutBest: 0 });
    expect(s.avgWin).toBeCloseTo(3.4333, 3);
    expect(s.avg).toBe(2);
    expect(s.profitFactor).toBeCloseTo(34.3333, 3);
  });
  it("gives no average win, average loss or profit factor where there is nothing to divide by", () => {
    expect(one([1, 2])).toMatchObject({ avgLoss: null, profitFactor: null });
    expect(one([-1, -2])).toMatchObject({ avgWin: null, profitFactor: 0 });
    expect(one([0])).toMatchObject({ avgWin: null, avgLoss: null, profitFactor: null });
  });
  it("measures the worst fall from the highest point so far, the start counted as zero", () => {
    expect(one([5, -2, -4, 10]).worstFall).toBe(6);
    expect(one([-3, 1, -4]).worstFall).toBe(6);
    expect(one([1, 2]).worstFall).toBe(0);
  });
  it("runs in the order the trades closed, however the answer is sorted", () => {
    const newestFirst = [5, -2, -4, 10].map((u, i) => trade(i, u)).reverse();
    const s = scorecards(view(newestFirst))[0]!;
    expect(s.worstFall).toBe(6);
    expect(s.running.points.map((p) => p.cum)).toEqual([5, 3, -1, 9]);
    expect([s.first, s.last]).toEqual(["2026-10-01", "2026-10-04"]);
  });
  it("keeps each trader's trades apart, and says on how many New York days it closed one", () => {
    const at = "2026-10-01T15:00:00Z";
    const got = scorecards(view([trade(1, 5, { closedAt: at }), trade(2, -1, { closedAt: at }), trade(3, 7, { engine: "gap_hunter" })]));
    expect(got.map((s) => [s.engine, s.n, s.usd, s.days])).toEqual([["gap_hunter", 1, 7, 1], ["options_clone", 2, 4, 1]]);
  });
  it("has no scorecard when no trade is listed", () => {
    expect(scorecards(view([]))).toEqual([]);
  });
});

describe("the scorecard's verdict", () => {
  it("is too early under the least number of trades, whatever they made", () => {
    expect(one(many(TRADES_TO_JUDGE - 1, () => 50)).verdict).toBe("early");
    expect(one(many(TRADES_TO_JUDGE - 1, () => -50)).verdict).toBe("early");
    expect(one(many(TRADES_TO_JUDGE, () => 50)).verdict).toBe("making");
  });
  it("says when it loses, when it breaks even, and when one trade carries it all", () => {
    expect(one(many(30, (i) => (i % 2 ? 1 : -2))).verdict).toBe("losing");
    expect(one(many(30, (i) => (i % 2 ? 1 : -1))).verdict).toBe("even");
    expect(one(many(30, (i) => (i === 7 ? 100 : -1))).verdict).toBe("one_trade");
    expect(one(many(30, (i) => (i === 7 ? 29 : -1))).verdict).toBe("even");
    expect(one(many(30, (i) => (i === 7 ? 30 : i === 8 ? 28 : -1))).verdict).toBe("one_trade");
  });
  it("gives no verdict when the list may not hold every closed trade", () => {
    const good = many(40, () => 5);
    expect(one(good, { unpriced: 1 }).verdict).toBe("incomplete");
    expect(one(good, { skipped: 1 }).verdict).toBe("incomplete");
    expect(one(good, { open: 1 }).verdict).toBe("making");
    expect(one(many(TRADES_LIMIT, () => 5)).verdict).toBe("incomplete");
    expect(one(many(TRADES_LIMIT - 1, () => 5)).verdict).toBe("making");
  });
});
