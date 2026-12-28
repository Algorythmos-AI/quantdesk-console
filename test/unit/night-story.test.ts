import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NightStoryCard } from "@/components/night-story";
import type { ApiResult } from "@/lib/api";
import { engineStory, summaryOf } from "@/lib/night-story";
import { pageOrders, type OrdersList } from "@/lib/reads";
import type { BookedTrade, OrderEvent, TradesView } from "@/lib/types";

const DAY = "2026-12-23";
const E = "options_clone";
const id = (n: number, day = "20261223", engine = E) => `qd-${engine}-${day}-${n.toString(16).padStart(16, "0")}`;
let seq = 0;
const ev = (intent: string, event: string, at: string, over: Record<string, unknown> = {}): OrderEvent & { id: number } => {
  seq += 1;
  return { schema: "quantdesk/order_event@1", id: seq, event, seq, intent_id: intent, engine: E, account_ref: "paper-main", client_order_id: null, broker_order_id: null, broker_status: null, qty_filled: null, avg_price: null, reason_code: null, raw: null, ts: `${DAY}T${at}Z`, ...over } as unknown as OrderEvent & { id: number };
};
const list = (rows: (OrderEvent & { id: number })[], over: Partial<OrdersList> = {}): ApiResult<OrdersList> => ({ ok: true, status: 200, data: { rows, skipped: 0, older: false, ...over } });
const trades = (rows: BookedTrade[] = [], over: Partial<TradesView> = {}): ApiResult<TradesView> => ({ ok: true, status: 200, data: { trades: rows, open: 0, unpriced: 0, skipped: 0, ...over } });
const down = { ok: false, reason: "unavailable", status: 503, code: null } as const;
const trade = (intentId: string, usd: number, over: Partial<BookedTrade> = {}): BookedTrade => ({ intentId, engine: E, r: null, realisedUsd: usd, closedAt: `${DAY}T18:00:00Z`, symbol: "SPY", assetClass: "option", side: "buy", qty: 1, entryAvg: 0.75, exitAvg: 0.55, endedBy: "stop", exitReason: null, entryReason: "ENTRY_INVENTED", ...over });
const bought = (n: number, at = "15:05", over: Record<string, unknown> = {}) => [
  ev(id(n), "intent_received", `${at}:00`),
  ev(id(n), "sent", `${at}:01`, { client_order_id: `${id(n)}-e1` }),
  ev(id(n), "fill", `${at}:03`, { client_order_id: `${id(n)}-e1`, qty_filled: 1, avg_price: 0.75, ...over }),
  ev(id(n), "protected", `${at}:04`, { client_order_id: `${id(n)}-p1`, broker_order_id: "b-1" }),
];
const story = (o: ApiResult<OrdersList>, t: ApiResult<TradesView> = trades()) => engineStory(E, DAY, o, t);
const draw = (o: ApiResult<OrdersList>, t: ApiResult<TradesView> = trades()) =>
  renderToStaticMarkup(h(NightStoryCard, { story: { day: DAY, engines: [story(o, t)] } })).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("what a trader did in a night", () => {
  it("joins a buy with its closed trade: what, why, how it ended and what it made", () => {
    const s = story(list(bought(1)), trades([trade(id(1), -20)]));
    expect(s.bought).toHaveLength(1);
    expect(s.bought[0]).toMatchObject({ symbol: "SPY", qty: 1, price: 0.75, setup: "Invented", state: "closed", usd: -20, ending: "The stop order sold it", stop: "placed", at: `${DAY}T15:05:03Z` });
  });
  it("tells only of the night asked for: a later session's orders and an earlier one's are not in it", () => {
    const later = ev(id(9, "20261224"), "rejected", "15:00:00", { ts: "2026-12-24T15:00:00Z", reason_code: "SPREAD_TOO_WIDE" });
    const before = ev(id(8, "20261222"), "rejected", "15:00:00", { ts: "2026-12-22T15:00:00Z", reason_code: "SPREAD_TOO_WIDE" });
    const s = story(list([later, ...bought(1), before]));
    expect(s.refused).toEqual([]);
    expect(s.bought).toHaveLength(1);
  });
  it("counts the trades of an earlier night that closed on this day apart: they are in its dollars and not told here", () => {
    const s = story(list([]), trades([trade(id(1, "20261222"), 5), trade(id(2, "20261222"), 5, { closedAt: "2026-12-22T18:00:00Z" })]));
    expect(s.bought).toEqual([]);
    expect(s.earlier).toBe(1);
  });
  it("still tells a trade whose order messages are missing, without a time", () => {
    const s = story(list([]), trades([trade(id(1), 5)]));
    expect(s.bought[0]).toMatchObject({ at: null, usd: 5, stop: "not_on_file" });
  });
  it("adds up the orders of one buy, each at its own running count", () => {
    const rows = [
      ev(id(1), "sent", "15:00:00", { client_order_id: `${id(1)}-e1` }),
      ev(id(1), "partial_fill", "15:00:01", { client_order_id: `${id(1)}-e1`, qty_filled: 1, avg_price: 1 }),
      ev(id(1), "partial_fill", "15:00:02", { client_order_id: `${id(1)}-e1`, qty_filled: 2, avg_price: 1 }),
      ev(id(1), "sent", "15:00:03", { client_order_id: `${id(1)}-e2` }),
      ev(id(1), "fill", "15:00:04", { client_order_id: `${id(1)}-e2`, qty_filled: 2, avg_price: 2 }),
    ];
    expect(story(list(rows)).bought[0]).toMatchObject({ qty: 4, price: 1.5 });
  });
});

describe("a buy that is not among the closed trades", () => {
  it("is not closed yet only when the list of trades is whole and no sale is on file", () => {
    expect(story(list(bought(1)), trades([], { open: 1 })).bought[0]).toMatchObject({ state: "open", usd: null, symbol: null });
  });
  it.each([
    ["the trades were not read", down as ApiResult<TradesView>],
    ["a closed trade has no price", trades([], { unpriced: 1 })],
    ["a row could not be read", trades([], { skipped: 1 })],
  ])("is not known when %s", (_, t) => {
    expect(story(list(bought(1)), t).bought[0]).toMatchObject({ state: "not_known", usd: null });
  });
  it("is not known when a sale is on file and no closed trade is", () => {
    const sale = ev(id(1), "fill", "16:00:00", { client_order_id: `${id(1)}-x1`, qty_filled: 1, avg_price: 1 });
    expect(story(list([...bought(1), sale])).bought[0]!.state).toBe("not_known");
  });
  it("says so when a check found its stop order missing", () => {
    expect(story(list([...bought(1), ev(id(1), "protect_missing", "15:06:00")])).bought[0]!.stop).toBe("gap");
  });
});

describe("orders that bought nothing", () => {
  const sent = (n: number) => ev(id(n), "sent", "15:00:00", { client_order_id: `${id(n)}-e1` });
  it("ended with nothing bought when withdrawn or run out", () => {
    const s = story(list([sent(1), ev(id(1), "cancel_confirmed", "15:10:00", { client_order_id: `${id(1)}-e1` }), sent(2), ev(id(2), "rejected", "21:00:00", { client_order_id: `${id(2)}-e1`, reason_code: "BROKER_EXPIRED" })]));
    expect(s.unfilled).toBe(2);
    expect(s.refused).toEqual([]);
  });
  it("is not known when no end is on file", () => {
    expect(story(list([sent(1)]))).toMatchObject({ unfilled: 0, unsettled: 1 });
  });
  it("groups refusals by their codes, tells a limit from a fault, and calls one a buy only when the record does", () => {
    const no = (n: number, at: string, code: string, over = {}) => ev(id(n), "rejected", at, { reason_code: code, ...over });
    const s = story(list([no(1, "15:00:00", "SPREAD_TOO_WIDE"), no(2, "16:00:00", "SPREAD_TOO_WIDE"), no(3, "17:00:00", "ACCOUNT_UNREADABLE", { client_order_id: `${id(3)}-e1` }), no(3, "17:00:01", "ACCOUNT_UNREADABLE")]));
    expect(s.refused).toMatchObject([
      { n: 1, fault: true, buys: 1 },
      { n: 2, fault: false, buys: 0, first: `${DAY}T15:00:00Z`, last: `${DAY}T16:00:00Z` },
    ]);
  });
  it("does not call a buy that filled on its second order refused", () => {
    const s = story(list([ev(id(1), "rejected", "15:04:00", { client_order_id: `${id(1)}-e0`, reason_code: "SIZE_ZERO" }), ...bought(1)]));
    expect(s.refused).toEqual([]);
    expect(s.bought).toHaveLength(1);
  });
});

describe("the words", () => {
  it("say that nothing is on file only from a whole read, and never why", () => {
    const quiet = summaryOf(story(list([])));
    expect(quiet).toContain("No order from this night is on file.");
    expect(quiet).toContain("may not have run");
  });
  it.each([
    ["the list stops before the night's start", list([], { older: true })],
    ["a message could not be read", list([], { skipped: 1 })],
    ["a message names no night", list([ev("not-an-id", "sent", "15:00:00")])],
  ])("never say nothing happened when %s", (_, o) => {
    const s = story(o);
    expect(s.orders).toBe("part");
    expect(summaryOf(s)).not.toContain("No order from this night");
    expect(draw(o)).toContain("may not be whole");
  });
  it("say that the orders are not known when they were not read, and still tell the closed trades", () => {
    const text = draw(down as ApiResult<OrdersList>, trades([trade(id(1), 5)]));
    expect(text).toContain("Orders: unknown.");
    expect(text).toContain("Made US$5.00");
    expect(text).not.toContain("No order from this night");
  });
  it("count what was done", () => {
    const s = story(list([...bought(1), ev(id(2), "rejected", "15:00:00", { reason_code: "SPREAD_TOO_WIDE" })]));
    expect(summaryOf(s)).toBe("Bought once. 1 request was refused.");
  });
  it("mention a message with nothing after it when nothing else happened", () => {
    expect(summaryOf(story(list([ev(id(1), "intent_received", "15:00:00")])))).toBe("No buy order is on file. 1 request is, and this page cannot say what became of it.");
  });
  it("always say that what it passed on is not visible here, and never ask for a trade by hand", () => {
    for (const text of [draw(list([])), draw(list(bought(1)), trades([], { open: 1 }))]) {
      expect(text).toContain("What it looked at and passed on");
      expect(text).toContain("Not visible here yet");
      expect(text).not.toMatch(/\b(sell it|close it|buy it|cancel it|by hand)\b/i);
    }
  });
  it("put a word beside every refusal, never colour alone", () => {
    const text = draw(list([ev(id(1), "rejected", "15:00:00", { reason_code: "SPREAD_TOO_WIDE" }), ev(id(2), "rejected", "15:00:00", { reason_code: "ACCOUNT_UNREADABLE" })]));
    expect(text).toContain("A limit did its job");
    expect(text).toContain("Fault in the desk");
  });
  it("say that the night is not known when the calendar was not read", () => {
    const text = renderToStaticMarkup(h(NightStoryCard, { story: { day: null, engines: [] } }));
    expect(text).toContain("Which night this is could not be read");
    expect(text).not.toContain("No order");
  });
});

describe("what the order service really writes on ordinary nights", () => {
  const MON = "20261222";
  const held = (event: string, over: Record<string, unknown> = {}) => ev(id(7, MON), event, "15:30:00", over);

  it("a trade held from an earlier night and sold: the sale's own request is no mystery, and the night is not empty", () => {
    const s = story(list([ev(id(1), "intent_received", "15:29:00"), held("sent", { client_order_id: `${id(7, MON)}-x0` }), held("fill", { client_order_id: `${id(7, MON)}-x0`, qty_filled: 1, avg_price: 1 })]), trades([trade(id(7, MON), 5)]));
    expect(s).toMatchObject({ held: 1, earlier: 1, bought: [] });
    expect(summaryOf(s)).toBe("No buy order is on file. It worked on 1 trade bought on an earlier night.");
  });
  it("a held trade's stop that sold, with no request at all, is not a night without orders", () => {
    const text = summaryOf(story(list([held("fill", { broker_order_id: "b-s", qty_filled: 1, avg_price: 1 })])));
    expect(text).toContain("It worked on 1 trade");
    expect(text).not.toContain("may not have run");
  });
  it("an order the broker never had is an order that did not get through, not one with no end", () => {
    const e0 = { client_order_id: `${id(1)}-e0` };
    const s = story(list([ev(id(1), "intent_received", "15:00:00"), ev(id(1), "sent", "15:00:01", e0), ev(id(1), "broker_response", "15:00:02", { ...e0, reason_code: "TRANSPORT_UNKNOWN" }), ev(id(1), "pending_unresolved", "15:00:03", e0), ev(id(1), "resolved", "15:01:00", { ...e0, reason_code: "ABSENT_AFTER_WINDOW" })]));
    expect(s).toMatchObject({ absent: 1, unsettled: 0, unfilled: 0 });
    expect(summaryOf(s)).toBe("1 buy order did not get through: the broker has no such order.");
  });
  it("one found late at the broker is not counted as absent", () => {
    const e0 = { client_order_id: `${id(1)}-e0` };
    expect(story(list([ev(id(1), "sent", "15:00:01", e0), ev(id(1), "resolved", "15:01:00", { ...e0, reason_code: "ABSENT_AFTER_WINDOW" }), ev(id(1), "resolved", "15:02:00", { ...e0, reason_code: "LATE_POLL" })]))).toMatchObject({ absent: 0, unsettled: 1 });
  });
  it("a stop order the broker refused is said in words, and so is one placed after it", () => {
    const no = ev(id(1), "rejected", "15:05:05", { client_order_id: `${id(1)}-p0`, reason_code: "BROKER_REFUSED" });
    const bare = [...bought(1).slice(0, 3), no];
    expect(story(list(bare)).bought[0]!.stop).toBe("gap");
    expect(draw(list(bare))).toContain("Refused or missing when last on file");
    const after = ev(id(1), "protected", "15:05:09", { client_order_id: `${id(1)}-p1` });
    expect(story(list([...bare, after])).bought[0]!.stop).toBe("placed_after_gap");
  });
  describe("the stop order's last word", () => {
    const p = (n: number) => ({ client_order_id: `${id(1)}-p${n}`, broker_order_id: `b-${n}` });
    const mine = (event: string, at: string, over: Record<string, unknown> = {}) => ev(id(1), event, at, over);
    // `protected` is written once a trade. A raise the broker refuses and the stop it takes after that write neither it nor `rerested`.
    const refusedRaise = () => [...bought(1), mine("cancel_requested", "15:20:00", p(1)), mine("cancel_confirmed", "15:20:01", p(1)), mine("sent", "15:20:02", { client_order_id: p(2).client_order_id }), mine("rejected", "15:20:03", { client_order_id: p(2).client_order_id, reason_code: "BROKER_REJECTED_422" })];
    const next = () => [mine("sent", "15:20:04", { client_order_id: p(3).client_order_id }), mine("broker_response", "15:20:05", { ...p(3), broker_status: "new" })];
    const stop = (rows: ReturnType<typeof bought>) => story(list(rows)).bought[0]!.stop;
    it.each<[string, () => ReturnType<typeof bought>]>([
      ["took", () => []],
      ["took and then filled", () => [mine("fill", "15:40:00", { ...p(3), qty_filled: 1, avg_price: 0.5 })]],
      ["took and that was withdrawn for a sale", () => [mine("cancel_confirmed", "15:40:00", p(3))]],
    ])("a refused raise, and then a stop the broker %s: placed again, not refused", (_, more) => {
      expect(stop([...refusedRaise(), ...next(), ...more()])).toBe("placed_after_gap");
    });
    it("one found at the broker after its answer was lost is placed", () => {
      // Made in the order they were written: the story sorts by that number.
      const lost = () => [mine("sent", "15:20:04", { client_order_id: p(3).client_order_id }), mine("broker_response", "15:20:05", { client_order_id: p(3).client_order_id, reason_code: "TRANSPORT_UNKNOWN" })];
      expect(stop([...refusedRaise(), ...lost()])).toBe("no_answer");
      expect(stop([...refusedRaise(), ...lost(), mine("resolved", "15:21:00", { ...p(3), reason_code: "FOUND_POLL" })])).toBe("placed_after_gap");
    });
    describe("one sent with no answer on file is never the calm line", () => {
      const p2 = { client_order_id: p(2).client_order_id };
      const moved = () => [...bought(1), mine("cancel_requested", "15:20:00", p(1)), mine("cancel_confirmed", "15:20:01", p(1)), mine("sent", "15:20:02", p2)];
      const unknown = () => [mine("broker_response", "15:20:05", { ...p2, reason_code: "TRANSPORT_UNKNOWN" }), mine("pending_unresolved", "15:20:09", { ...p2, reason_code: "NOT_FOUND_AFTER_TIMEOUT" })];
      it("a stop that was moved up", () => {
        for (const rows of [moved(), [...moved(), ...unknown()]]) {
          expect(stop(rows)).toBe("no_answer");
          for (const t of [trades([], { open: 1 }), trades([trade(id(1), 5)])]) {
            const text = draw(list(rows), t);
            expect(text).toContain("Sent, and no answer on file");
            expect(text).not.toMatch(/placed at the broker/i);
          }
        }
      });
      it("the first stop of a trade", () => {
        const first = [...bought(1).slice(0, 3), mine("sent", "15:05:04", p(1))];
        expect(stop(first)).toBe("no_answer");
        expect(draw(list(first))).not.toContain("No word of it on file");
      });
      it("a late word on the stop before it does not answer for it", () => {
        expect(stop([...moved(), mine("broker_response", "15:20:06", p(1))])).toBe("no_answer");
      });
      it.each<[string, () => ReturnType<typeof bought>, string]>([
        ["the broker answered", () => [mine("broker_response", "15:20:03", p(2))], "placed"],
        ["it was found withdrawn", () => [...unknown(), mine("cancel_confirmed", "15:21:00", p(2)), mine("resolved", "15:21:01", { ...p(2), reason_code: "FOUND_POLL" })], "placed"],
        ["it had run out", () => [...unknown(), mine("rejected", "21:00:00", { ...p(2), reason_code: "BROKER_EXPIRED" })], "placed"],
        ["it never arrived", () => [...unknown(), mine("resolved", "15:22:00", { ...p2, reason_code: "ABSENT_AFTER_WINDOW" })], "gap"],
      ])("until %s", (_, more, word) => expect(stop([...moved(), ...more()])).toBe(word));
    });
    it("one the broker answered and then refused is refused, though it was found there", () => {
      expect(stop([...refusedRaise(), ...next(), mine("rejected", "15:20:06", { ...p(3), reason_code: "BROKER_REJECTED" }), mine("resolved", "15:20:07", { ...p(3), reason_code: "FOUND_POLL" })])).toBe("gap");
    });
    it("one that never arrived is missing, until it turns up", () => {
      const never = [...bought(1), mine("cancel_confirmed", "15:20:01", p(1)), mine("sent", "15:20:02", { client_order_id: p(2).client_order_id }), mine("resolved", "15:22:00", { client_order_id: p(2).client_order_id, reason_code: "ABSENT_AFTER_WINDOW" })];
      expect(stop(never)).toBe("gap");
      expect(stop([...never, mine("resolved", "15:23:00", { ...p(2), reason_code: "LATE_POLL" })])).toBe("placed_after_gap");
    });
    it("a stop of the broker's own making that sold, after it was found missing, did its work", () => {
      expect(stop([...bought(1), mine("protect_missing", "15:20:00"), mine("fill", "15:30:00", { broker_order_id: "b-9", qty_filled: 1, avg_price: 0.5 })])).toBe("placed_after_gap");
    });
    it("a trade not closed was given its stop, and only Live says whether it still rests", () => {
      const words = "Was placed at the broker. Live says whether it still rests.";
      const ranOut = mine("rejected", "21:00:00", { ...p(1), reason_code: "BROKER_EXPIRED" });
      for (const rows of [bought(1), [...bought(1), ranOut], [...bought(1), mine("cancel_confirmed", "15:20:01", p(1))]]) {
        expect(draw(list(rows), trades([], { open: 1 }))).toContain(words);
        expect(draw(list(rows), down as ApiResult<TradesView>)).toContain(words);
      }
      expect(draw(list([...refusedRaise(), ...next()]), trades([], { open: 1 }))).toContain("Was placed at the broker, after being refused or missing for a time. Live says whether it still rests.");
      const closed = draw(list(bought(1)), trades([trade(id(1), 5)]));
      expect(closed).toContain("Placed at the broker");
      expect(closed).not.toContain("Live says");
    });
  });
  it.each([
    ["was withdrawn with nothing bought", "cancel_confirmed", { qty_filled: 0 }],
    ["never arrived", "resolved", { reason_code: "ABSENT_AFTER_WINDOW" }],
  ])("a buy of an earlier night that %s is no trade worked on", (_, event, over) => {
    const s = story(list([held("sent", { client_order_id: `${id(7, MON)}-e0`, ts: "2026-12-22T20:59:00Z" }), held(event, { client_order_id: `${id(7, MON)}-e0`, ...over })]));
    expect(s.held).toBe(0);
    expect(summaryOf(s)).not.toContain("earlier night");
  });
  it("a held trade whose stop was moved, or whose sale was refused, was worked on", () => {
    for (const over of [{ client_order_id: `${id(7, MON)}-p2` }, { client_order_id: `${id(7, MON)}-x0` }]) expect(story(list([held("sent", over)])).held).toBe(1);
    expect(story(list([held("protect_missing")])).held).toBe(1);
  });
  describe("the stop of a trade held from an earlier night", () => {
    const HELD = "It worked on 1 trade bought on an earlier night.";
    const LOOK = "Live says whether there is a stop now.";
    const p = (n: number) => ({ client_order_id: `${id(7, MON)}-p${n}` });
    const on = (day: string, event: string, over: Record<string, unknown> = {}) => ({ ...held(event, over), ts: `${day}T15:30:00Z` });
    const told = (rows: ReturnType<typeof held>[], t?: ApiResult<TradesView>) => summaryOf(story(list(rows), t));
    const GAP = "Its stop was refused or missing when last on file that night.";
    const ENDED = "Its last stop was withdrawn or ran out, and no newer one was on file that night.";
    const LOST = "Its stop was sent, and no answer was on file that night, so it may not have been in place.";
    const SOLD = "Its stop was refused or missing for a time before a sale.";
    const SINCE = "That trade has been closed since.";
    const sale = () => held("fill", { client_order_id: `${id(7, MON)}-x0`, qty_filled: 1, avg_price: 0.5 });
    it.each<[string, () => ReturnType<typeof held>[], string]>([
      ["was found missing", () => [held("protect_missing")], GAP],
      ["was refused by the broker", () => [held("rejected", { ...p(1), reason_code: "BROKER_REFUSED" })], GAP],
      ["was sent with no answer", () => [held("sent", p(2))], LOST],
      ["was missing and then placed again", () => [held("protect_missing"), held("rerested", p(3))], "Its stop was refused or missing for a time, and one was placed after that."],
      ["was withdrawn, with none after it", () => [held("protected", p(0)), held("cancel_requested", p(0)), held("cancel_confirmed", p(0))], ENDED],
      ["ran out at the close, with none after it", () => [held("protected", p(0)), held("rejected", { ...p(0), reason_code: "BROKER_EXPIRED" })], ENDED],
      ["was missing, placed again, and then withdrawn", () => [held("protect_missing"), held("sent", p(1)), held("rerested", p(1)), held("cancel_confirmed", p(1))], ENDED],
      ["had no answer, was found withdrawn, and the lost answer came last", () => [held("sent", p(1)), held("broker_response", { ...p(1), reason_code: "TRANSPORT_UNKNOWN" }), held("cancel_confirmed", p(1)), held("resolved", { ...p(1), reason_code: "FOUND_CANCELED" })], ENDED],
      ["was found late after all, and then withdrawn", () => [held("sent", p(0)), held("resolved", { ...p(0), reason_code: "ABSENT_AFTER_WINDOW" }), held("sent", p(1)), held("rejected", { ...p(1), reason_code: "BROKER_REFUSED" }), held("resolved", { ...p(0), reason_code: "LATE_FOUND" }), held("cancel_confirmed", p(0))], ENDED],
      ["ran out that night, with one placed the day after", () => [held("protected", p(0)), held("rejected", { ...p(0), reason_code: "BROKER_EXPIRED" }), on("2026-12-24", "sent", p(1)), on("2026-12-24", "protected", p(1))], ENDED],
      ["was missing for a time, before a sale whose trade is not among the closed ones", () => [held("protect_missing"), sale()], SOLD],
      ["was withdrawn after a gap whose stop has no end on file", () => [held("protected", p(0)), held("protect_missing", p(0)), held("sent", p(1)), held("rerested", p(1)), held("cancel_confirmed", p(1))], ENDED],
      ["was the broker's own first, and then ours was withdrawn", () => [held("protected", { client_order_id: null }), held("sent", p(1)), held("protected", p(1)), held("cancel_confirmed", p(1))], ENDED],
      ["went missing after a part of it was sold", () => [held("protected", p(0)), held("cancel_confirmed", p(0)), sale(), held("sent", p(1)), held("rerested", p(1)), held("protect_missing", p(1))], GAP],
      ["was withdrawn after a part of it was sold", () => [held("protected", p(0)), held("cancel_confirmed", p(0)), sale(), held("sent", p(1)), held("rerested", p(1)), held("cancel_confirmed", p(1))], ENDED],
      ["was withdrawn after a part sale, and was placed before that sale", () => [held("protected", p(0)), held("cancel_confirmed", p(0)), held("sent", p(1)), held("rerested", p(1)), sale(), held("cancel_confirmed", p(1))], ENDED],
      ["was missing, and the same one was found to rest after all", () => [held("protected", p(0)), held("protect_missing", p(0)), held("sent", p(1)), held("rejected", { ...p(1), reason_code: "BROKER_REJECTED_403" }), held("rerested", p(0))], "Its stop was refused or missing for a time, and one was placed after that."],
      ["was missing the night before and on none since", () => [on("2026-12-22", "protect_missing"), held("sent", { client_order_id: `${id(7, MON)}-x0` })], GAP],
    ])("that %s is told, with where to look", (_, rows, words) => {
      expect(told(rows())).toBe(`No buy order is on file. ${HELD} ${words} ${LOOK}`);
    });
    it("is told beside a request that was not done, which must not read as if all is well", () => {
      const text = draw(list([held("protect_missing"), ev(id(1), "rejected", "15:31:00", { reason_code: "STOP_NOT_RAISED" })]));
      expect(text).toContain(`${HELD} ${GAP} ${LOOK}`);
      expect(text).not.toContain("it stands");
    });
    it.each<[string, () => ReturnType<typeof held>[]]>([
      ["it was only placed", () => [held("protected", p(1))]],
      ["the rows hold no word of it", () => [held("sent", { client_order_id: `${id(7, MON)}-x0` })]],
      ["it was withdrawn for a sale, and the sale is on file", () => [held("protected", p(0)), held("cancel_confirmed", p(0)), sale()]],
      ["one of two was withdrawn and the other rests", () => [held("protected", p(0)), held("sent", p(1)), held("broker_response", p(1)), held("cancel_confirmed", p(1))]],
      ["the old one's end came after the newer one was placed", () => [held("protected", p(0)), held("sent", p(1)), held("broker_response", p(1)), held("cancel_confirmed", p(0))]],
      ["one was withdrawn and a newer one placed", () => [held("protected", p(0)), held("cancel_confirmed", p(0)), held("sent", p(1)), held("broker_response", p(1))]],
      ["it was missing and placed again on the night before only", () => [on("2026-12-22", "protect_missing"), on("2026-12-22", "rerested", p(1)), held("sent", { client_order_id: `${id(7, MON)}-x0` })]],
      ["it went missing only on the day after", () => [held("protected", p(1)), on("2026-12-24", "protect_missing")]],
    ])("is not spoken of when %s", (_, rows) => {
      expect(told(rows())).toBe(`No buy order is on file. ${HELD}`);
    });
    it("of a trade that is closed by now is told as it was that night, and Live is not named: it has nothing to say of it", () => {
      const onDay = trades([trade(id(7, MON), 5)]);
      const later = trades([trade(id(7, MON), 5, { closedAt: "2026-12-24T18:00:00Z" })]);
      const ended = () => [held("protected", p(0)), held("cancel_confirmed", p(0))];
      expect(told([held("protect_missing"), held("rerested", p(1))], onDay)).toBe(`No buy order is on file. ${HELD} ${SOLD}`);
      expect(told(ended(), onDay)).toBe(`No buy order is on file. ${HELD}`);
      expect(told(ended(), later)).toBe(`No buy order is on file. ${HELD} ${ENDED} ${SINCE}`);
      expect(told([held("protect_missing")], later)).toBe(`No buy order is on file. ${HELD} ${GAP} ${SINCE}`);
    });
    it("is counted when more than one trade was held, each stop once", () => {
      const other = id(6, MON);
      expect(told([held("protect_missing"), ev(other, "sent", "15:30:00", { client_order_id: `${other}-p0` })])).toBe(`No buy order is on file. It worked on 2 trades bought on an earlier night. Of their stops: 1 was refused or missing when last on file that night; 1 was sent, and no answer was on file that night, so it may not have been in place. ${LOOK}`);
    });
  });
  it("a stop that ran out at the close is no refusal", () => {
    expect(story(list([...bought(1), ev(id(1), "rejected", "21:00:00", { client_order_id: `${id(1)}-p1`, reason_code: "BROKER_EXPIRED" })])).bought[0]!.stop).toBe("placed");
  });
  it("a sale the broker refused is told with its trade", () => {
    expect(draw(list([...bought(1), ev(id(1), "rejected", "16:00:00", { client_order_id: `${id(1)}-x0`, reason_code: "BROKER_REFUSED" })]))).toContain("1 sale order was refused");
  });
  it("an order withdrawn after buying a part of it is a buy", () => {
    const e0 = { client_order_id: `${id(1)}-e0` };
    const s = story(list([ev(id(1), "sent", "15:00:00", e0), ev(id(1), "cancel_confirmed", "15:10:00", { ...e0, qty_filled: 1 })]));
    expect(s.unfilled).toBe(0);
    expect(s.bought[0]).toMatchObject({ qty: 1, price: null });
  });
  it.each([
    ["STOP_NOT_RAISED", "The trader asked for a stop no higher than the level this trade already had, so nothing was moved."],
    ["STOP_MOVE_DEFERRED", "The stop could not be moved up at once, and the old stop may already have been withdrawn. The order service kept the new level to try later, and this record does not say how that ended. Live says whether a stop rests now."],
    ["NOT_OPEN", "The trade was not open at that moment: still being bought, being closed or already sold. No stop was moved."],
  ])("%s refused nothing: it is no fault, no refusal, and is said in a plain sentence", (code, words) => {
    const rows = list([ev(id(1), "rejected", "15:00:00", { reason_code: code })]);
    const s = story(rows);
    expect(s.refused).toEqual([]);
    expect(s).toMatchObject({ notDone: [{ words, n: 1 }] });
    expect(summaryOf(s)).toBe("1 request to move a stop was not done when asked.");
    const text = draw(rows);
    expect(text).toContain(words);
    expect(text).toContain("Not refused, and not done when asked");
    expect(text).not.toMatch(/Fault in the desk|A limit did its job|Refused, and why|no plain sentence/);
  });
  it("one that carries a real fault beside it stays a refusal", () => {
    expect(story(list([ev(id(1), "rejected", "15:00:00", { reason_code: "STOP_MOVE_DEFERRED", reason_codes: ["STOP_MOVE_DEFERRED", "ACCOUNT_UNREADABLE"] })])).refused[0]).toMatchObject({ n: 1, fault: true });
  });
  it("what was not read, or may be missing, is not known: never said not to be on file", () => {
    const t = trades([trade(id(1), 5)]);
    for (const o of [down as ApiResult<OrdersList>, list([], { older: true })]) {
      const text = draw(o, t);
      expect(text).toContain("When Not known");
      expect(text).toContain("Stop order Not known");
      expect(text).not.toMatch(/When Not on file|No word of it on file/);
    }
    expect(draw(list([]), t)).toContain("Stop order No word of it on file");
  });
  it("reading back stops only at a page of which every row is from before the night: one old row that came late does not end it", async () => {
    const old = (n: number) => ev(id(n, MON), "sent", "15:00:00", { ts: "2026-12-22T15:00:00Z" });
    const pages = [[ev(id(1), "sent", "15:00:00"), old(8)], [ev(id(2), "sent", "14:59:00"), old(9)], [old(5), old(6)], [old(3), old(4)]];
    let n = 0;
    const page = async () => ({ ok: true as const, status: 200, data: { rows: pages[n]!, skipped: 0, next_before_id: 100 - n++ } });
    const r = await pageOrders(page as unknown as Parameters<typeof pageOrders>[0], { pageSize: 2, maxPages: 9, since: DAY, dayOf: (e) => e.ts.slice(0, 10), wholePage: true });
    expect(n).toBe(3);
    expect(r).toMatchObject({ ok: true, data: { older: false, rows: { length: 6 } } });
  });
  it("a count from a list that may not be whole is a least count, and no promise is made of a refused sale", () => {
    expect(summaryOf(story(list(bought(1), { older: true })))).toBe("Bought at least once.");
    expect(draw(list([ev(id(1), "rejected", "15:00:00", { reason_code: "SPREAD_TOO_WIDE" })]))).not.toContain("until it goes through");
  });
});
