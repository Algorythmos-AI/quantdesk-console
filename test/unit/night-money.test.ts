import { describe, expect, it } from "vitest";
import type { ApiResult } from "@/lib/api";
import { nightMoney } from "@/lib/night-money";
import type { Night } from "@/lib/morning";
import type { BookedTrade, TradesView } from "@/lib/types";

const trade = (closedAt: string, realisedUsd: number): BookedTrade => ({ intentId: `qd-x-${closedAt}-${realisedUsd}`, engine: "options_clone", r: null, realisedUsd, closedAt, symbol: "SPY", assetClass: "option", side: "buy", qty: 1, entryAvg: 0.75, exitAvg: 0.55 });
const read = (trades: BookedTrade[], over: Partial<TradesView> = {}): ApiResult<TradesView> => ({ ok: true, data: { trades, open: 0, unpriced: 0, skipped: 0, ...over } }) as ApiResult<TradesView>;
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
});
