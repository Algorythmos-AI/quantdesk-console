import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeMoney } from "@/components/night-money";
import type { ApiResult } from "@/lib/api";
import { nightMoney as moneyOf } from "@/lib/night-money";
import type { Night } from "@/lib/morning";
import type { BookedTrade, TradesView } from "@/lib/types";

const trade = (closedAt: string, realisedUsd: number): BookedTrade => ({ intentId: `qd-x-${closedAt}-${realisedUsd}`, engine: "options_clone", r: null, realisedUsd, closedAt, symbol: "SPY", assetClass: "option", side: "buy", qty: 1, entryAvg: 0.75, exitAvg: 0.55 });
const read = (trades: BookedTrade[], over: Partial<TradesView> = {}): ApiResult<TradesView> => ({ ok: true, data: { trades, open: 0, unpriced: 0, skipped: 0, ...over } }) as ApiResult<TradesView>;
/** Drawn the morning after, by a read that reaches 8 days back. */
const nightMoney = (trades: ApiResult<TradesView>, night: Night, at = "2026-12-24T03:00:00Z") => moneyOf(trades, night, { atMs: Date.parse(at), daysBack: 8 });
const WED: Night = { kind: "session", day: "2026-12-23", runningNow: false };
const TRADES = [trade("2026-12-23T15:00:00Z", -12.5), trade("2026-12-23T18:00:00Z", 2.25), trade("2026-12-22T20:00:00Z", 30), trade("2026-12-18T20:00:00Z", 99), trade("2026-12-24T15:00:00Z", 7)];

describe("the dollars of the night reported", () => {
  it("counts that session's closed trades and its week up to that day, never a later day's", () => {
    const m = nightMoney(read(TRADES), WED);
    if (m.kind !== "known") throw new Error(m.kind);
    expect(m.day).toBe("2026-12-23");
    expect(m.session).toMatchObject({ usd: -10.25, trades: 2, won: 1, lost: 1 });
    expect(m.week).toMatchObject({ usd: 19.75, trades: 3 });
    expect(m.open).toBe(0);
  });
  it("tells of the last session on a closed day", () => {
    const m = nightMoney(read([trade("2026-12-24T17:00:00Z", 5)]), { kind: "closed", day: "2026-12-26", lastSession: "2026-12-24", runningNow: false });
    expect(m).toMatchObject({ kind: "known", day: "2026-12-24", session: { usd: 5, trades: 1 } });
  });
  it("says that no trade closed only from a whole read", () => {
    expect(nightMoney(read([]), WED)).toMatchObject({ kind: "known", session: { trades: 0, usd: 0 } });
  });
  it.each([
    ["a closed trade has no price", read(TRADES, { unpriced: 1 }), "incomplete"],
    ["a row could not be read", read(TRADES, { skipped: 1 }), "incomplete"],
    ["a trade's day cannot be read", read([trade("not a time", 5)]), "incomplete"],
    ["a trade's dollars are no number", read([trade("2026-12-23T15:00:00Z", Number.NaN)]), "incomplete"],
    ["the read failed", { ok: false, reason: "unavailable", status: 503, code: null } as ApiResult<TradesView>, "unread"],
  ])("is not known when %s", (_, trades, why) => {
    expect(nightMoney(trades, WED)).toEqual({ kind: "not_known", why });
  });
  it("is not known when which night it is could not be read, or no last session is known", () => {
    expect(nightMoney(read(TRADES), { kind: "not_known" })).toEqual({ kind: "not_known", why: "night" });
    expect(nightMoney(read(TRADES), { kind: "closed", day: "2026-12-26", lastSession: null, runningNow: false })).toEqual({ kind: "not_known", why: "night" });
  });
  it("carries the trades still open, which no figure counts", () => {
    expect(nightMoney(read(TRADES, { open: 1 }), WED)).toMatchObject({ kind: "known", open: 1 });
  });
  it("does not give a week whose first day the read may not hold whole, and still gives the session", () => {
    // Tuesday, after a Monday holiday: the last session is Friday, and 8 days back is inside that week's Monday.
    const fri: Night = { kind: "session", day: "2027-01-15", runningNow: true };
    const t = read([trade("2027-01-15T18:00:00Z", 5), trade("2027-01-11T20:00:00Z", 3)]);
    expect(nightMoney(t, fri, "2027-01-19T16:00:00Z")).toMatchObject({ kind: "known", session: { usd: 5, trades: 1 }, week: null });
    // The day before, the read holds all of that Monday.
    expect(nightMoney(t, fri, "2027-01-18T16:00:00Z")).toMatchObject({ kind: "known", week: { usd: 8, trades: 2 } });
  });
  it("is not known when the session itself is older than the read", () => {
    expect(nightMoney(read(TRADES), WED, "2026-12-31T16:00:00Z")).toEqual({ kind: "not_known", why: "incomplete" });
  });
  it("is not known when the answer is as long as the api gives: older trades may be cut off", () => {
    expect(nightMoney(read(Array.from({ length: 500 }, (_, i) => ({ ...trade("2026-12-23T15:00:00Z", 1), intentId: `t${i}` }))), WED)).toEqual({ kind: "not_known", why: "incomplete" });
  });
});

describe("the words beside the dollars", () => {
  const draw = (over: Partial<TradesView>) => renderToStaticMarkup(h(HomeMoney, { money: nightMoney(read(TRADES, over), WED), daysBack: 8 }));
  const missing = "It may still be held. If it was an option that expired unsold, that is a loss missing here.";
  it("say right under the figure that a trade without a sale is not counted and may be a loss", () => {
    const html = draw({ open: 1 });
    expect(html).toContain(`1 trade is not fully sold on record and is not counted. ${missing}`);
    expect(html.indexOf(missing)).toBeGreaterThan(html.indexOf("home-money-figure"));
    expect(html.indexOf(missing)).toBeLessThan(html.indexOf("home-money-week"));
    expect(draw({ open: 2 })).toContain("2 trades are not fully sold on record and are not counted. They may still be held. If one was an option that expired unsold, that is a loss missing here.");
  });
  it("say with none open too that a trade bought before the days read is not seen", () => {
    const html = draw({ open: 0 });
    expect(html).not.toContain("sold on record and");
    expect(html).toContain("A trade bought more than 8 days ago that is not fully sold on record is not seen here either.");
  });
});
