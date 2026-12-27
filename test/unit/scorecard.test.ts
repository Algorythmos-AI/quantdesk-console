import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Scorecard } from "@/components/scorecard";
import { scorecards, TRADES_TO_JUDGE, type Score } from "@/lib/scorecard";
import { parseTrades, TRADES_LIMIT } from "@/lib/reads";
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
    // An option that expired worthless has no sale on record: it stays "open", and it is a whole loss.
    expect(one(good, { open: 1 }).verdict).toBe("incomplete");
    expect(one(many(3, () => 5), { open: 1 }).verdict).toBe("incomplete");
    expect(one(many(TRADES_LIMIT, () => 5)).verdict).toBe("incomplete");
    // A full answer is said as one: no trade of it is open, unpriced or unread.
    expect(one(many(TRADES_LIMIT, () => 5)).full).toBe(true);
    expect(one(many(TRADES_LIMIT - 1, () => 5)).full).toBe(false);
    expect(one(many(TRADES_LIMIT - 1, () => 5)).verdict).toBe("making");
  });
});

describe("how the trades ended", () => {
  it("groups by ending and reason, the most frequent first, and what is not known last", () => {
    const s = scorecards(view([
      trade(1, -5, { endedBy: "stop" }), trade(2, -7, { endedBy: "stop" }), trade(3, 9, { endedBy: "bot", exitReason: "EXIT_INVENTED" }),
      trade(4, 1, { endedBy: "order_service" }), trade(5, 2, { endedBy: "mixed" }), trade(6, 3), trade(7, 3), trade(8, 3, { endedBy: null }),
    ]))[0]!;
    expect(s.endings.map((e) => [e.name, e.n, e.usd])).toEqual([
      ["The stop order sold it", 2, -12],
      ["Closed by the order service", 1, 1],
      ["More than one way", 1, 2],
      ["The bot sold it, in its words: exit invented", 1, 9],
      ["Not known", 3, 9],
    ]);
  });
  it("does not make up a reason the bot did not leave", () => {
    expect(scorecards(view([trade(1, 1, { endedBy: "bot" })]))[0]!.endings[0]!.name).toBe("The bot sold it, no reason on file");
  });
});

describe("what buying cost over the price seen", () => {
  it("is dollars a trade, an option's hundred in it, over the trades that say both prices", () => {
    const s = scorecards(view([trade(1, 5, { entrySeen: 0.95 }), trade(2, 5, { entrySeen: 1.01, qty: 2 }), trade(3, 5), trade(4, 5, { entrySeen: null })]))[0]!;
    expect(s.entryCost).toEqual({ usd: 1.5, n: 2 });
  });
  it("counts a stock at one, and a short the other way", () => {
    expect(scorecards(view([trade(1, 5, { entrySeen: 0.95, assetClass: "stock", qty: 100 })]))[0]!.entryCost).toEqual({ usd: 5, n: 1 });
    expect(scorecards(view([trade(1, 5, { entrySeen: 1.05, side: "sell" })]))[0]!.entryCost).toEqual({ usd: 5, n: 1 });
  });
  it("is not known where a price, the side, the kind or the quantity is missing", () => {
    for (const over of [{}, { entryAvg: null }, { side: null }, { assetClass: null }, { qty: null }] as Partial<BookedTrade>[])
      expect(scorecards(view([trade(1, 5, { entrySeen: "entryAvg" in over || Object.keys(over).length > 0 ? 0.9 : null, ...over })]))[0]!.entryCost).toBeNull();
  });
});

describe("results by setup", () => {
  it("groups by the bot's own code, the most frequent first, and what is not known last", () => {
    const s = scorecards(view([
      trade(1, 5, { entryReason: "ENTRY_INVENTED" }), trade(2, -2, { entryReason: "ENTRY_INVENTED" }), trade(3, 9, { entryReason: "ENTRY_MADE_UP" }),
      trade(4, 1), trade(5, 1, { entryReason: "ENTRY" }), trade(6, 1, { entryReason: "OTHER_CODE" }),
    ]))[0]!;
    expect(s.setups).toEqual([
      { name: "Invented", n: 2, usd: 3 },
      { name: "Made up", n: 1, usd: 9 },
      { name: "Other code", n: 1, usd: 1 },
      { name: "Not known", n: 2, usd: 2 },
    ]);
  });
});

describe("the api's newer trade fields", () => {
  const row = { intent_id: "t", engine: "options_clone", realised_usd: 1, r: null, closed_at: "2026-10-01T15:00:00Z" };
  const parse = (over: object, top: object = {}) => parseTrades({ trades: [{ ...row, ...over }], open: 0, unpriced: 0, ...top })!;
  it("are read when they are sent", () => {
    const v = parse({ ended_by: "bot", exit_reason: "EXIT_INVENTED", entry_seen: 0.9, entry_reason: "ENTRY_INVENTED" }, { unfilled: 3 });
    expect(v.trades[0]).toMatchObject({ endedBy: "bot", exitReason: "EXIT_INVENTED", entrySeen: 0.9, entryReason: "ENTRY_INVENTED" });
    expect(v.unfilled).toBe(3);
  });
  it("are not known from an api that does not send them, or sends what cannot be read, and the trade still counts", () => {
    for (const v of [parse({}), parse({ ended_by: "luck", exit_reason: "<b>", entry_seen: -1, entry_reason: "<b>" }, { unfilled: "3" })]) {
      expect(v.trades).toHaveLength(1);
      expect(v.skipped).toBe(0);
      expect(v.trades[0]).toMatchObject({ endedBy: null, exitReason: null, entrySeen: null, entryReason: null });
      expect(v.unfilled).toBeNull();
    }
  });
});

describe("the card's words", () => {
  const draw = (s: Score) => renderToStaticMarkup(h(Scorecard, { score: s, daysBack: 90 })).replace(/&#x27;/g, "'");
  const bought = (engine: string, entrySeen: number) => draw(scorecards(view([trade(1, 5, { engine, entryAvg: 0.98, entrySeen })]))[0]!);

  it("name the price each trader wrote down, and never call paying less than it a saving", () => {
    const options = bought("options_clone", 1);
    expect(options).toContain("Paid when buying, against the asking price");
    expect(options).toContain("US$2.00 under it");
    expect(options).toContain("That is not a saving");
    expect(options).not.toContain("middle price");
    const stocks = bought("gap_hunter", 1);
    expect(stocks).toContain("Paid when buying, against the middle price");
    expect(stocks).not.toContain("asking price");
    const other = bought("another", 1);
    expect(other).toContain("against the price it wrote down");
    expect(other).toContain("That is not a saving");
    for (const html of [options, stocks, other]) expect(html).not.toMatch(/US\$2\.00 less/);
    expect(bought("options_clone", 0.96)).toContain("US$2.00 over it");
    expect(bought("options_clone", 0.98)).toContain("The same");
  });

  it("never draw a profit factor just off 1 as 1.00", () => {
    const pf = (last: number) => draw(one([...many(20, () => 1000), ...many(19, () => -1000), last]));
    expect(pf(-1040)).toContain("Just under 1");
    expect(pf(-960)).toContain("Just over 1");
    expect(pf(-1000)).toContain("1.00");
    for (const html of [pf(-1040), pf(-960)]) expect(html).not.toContain(">1.00<");
  });
});
