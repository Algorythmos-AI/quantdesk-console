import { describe, expect, it } from "vitest";
import { findDenied } from "@/lib/denylist";
import { butStale, describeAge, freshnessOf, isStale, staleReason } from "@/lib/freshness";
import { hero, ladder, timeline } from "@/lib/now-state";
import { protectionOf } from "@/lib/safety";
import { intentDay, nyDate } from "@/lib/ny";
import { CLEAN_NEEDED, progressView } from "@/lib/progress-strip";
import { drawableCurve, MIN_TRADES, rCurve } from "@/lib/r-curve";
import { sloVerdict, SLO_ROWS } from "@/lib/slo";
import { tradesFromApi } from "@/lib/trades";
import { parseTrades } from "@/lib/reads";
import type { OrderEvent, SnapshotRow } from "@/lib/types";
import { buildFixtures, engineState, intentId } from "../fixtures/data";

const NOW = Date.UTC(2026, 11, 1, 15, 0, 0);
const fx = buildFixtures(NOW);
const snapRow = (engine: string, over: Partial<SnapshotRow> = {}): SnapshotRow => ({ ...(structuredClone((fx.snapshots[engine] as { snapshots: SnapshotRow[] }).snapshots[0]!)), ...over });

describe("freshness", () => {
  it("is judged from the api's age and stale flag against the feed's rhythm", () => {
    expect(freshnessOf({ ageS: 3, stale: false }).state).toBe("fresh");
    expect(freshnessOf({ ageS: 60, stale: false }).state).toBe("fresh");
    expect(freshnessOf({ ageS: 80, stale: false }).state).toBe("late");
    expect(freshnessOf({ ageS: 5, stale: true }).state).toBe("late");
    expect(freshnessOf({ ageS: 200, stale: true }).state).toBe("stopped");
    expect(freshnessOf({ ageS: null }).state).toBe("unknown");
    expect(freshnessOf({ ageS: -1 }).state).toBe("unknown");
  });
  it("never calls a quiet feed asleep: there is no weekday assumption", () => {
    expect(freshnessOf({ ageS: 30 * 3600, stale: true }).state).toBe("stopped");
  });
  it("describes an age", () => {
    expect(describeAge(null)).toBe("not sent");
    expect(describeAge(-1)).toBe("age not known");
    expect(describeAge(Number.NaN)).toBe("age not known");
    expect(describeAge(0)).toBe("just now");
    expect(describeAge(30)).toBe("30 s ago");
    expect(describeAge(125)).toBe("2 min ago");
  });
});

describe("now-state sentence", () => {
  it("says there is no snapshot yet, and a late snapshot first", () => {
    expect(hero({ snapshot: null, kill: null }).word).toBe("No snapshot yet");
    expect(hero({ snapshot: snapRow("gap_hunter", { stale: true, age_s: 100 }), kill: { state: null, unreadable: false } }).word).toBe("Snapshot late");
  });
  it("reads a kill, a latch, an unprotected position, a trade, flat", () => {
    expect(hero({ snapshot: snapRow("gap_hunter"), kill: { state: 1, unreadable: false } }).word).toBe("Kill switch on");
    const latched = snapRow("gap_hunter");
    latched.state.latches = ["DAY_LOSS"];
    expect(hero({ snapshot: latched, kill: { state: null, unreadable: false } }).word).toBe("Stopped by its limits");
    const bare = snapRow("gap_hunter");
    bare.state.positions[0]!.protected_at_broker = false;
    expect(hero({ snapshot: bare, kill: { state: null, unreadable: false } }).word).toBe("Position without a stop");
    expect(hero({ snapshot: snapRow("gap_hunter"), kill: { state: null, unreadable: false } }).word).toBe("In a trade");
    expect(hero({ snapshot: snapRow("options_clone"), kill: { state: null, unreadable: false } }).word).toBe("Armed, flat");
  });
});

describe("timeline and ladder", () => {
  it("lists today's events in order, in the contract's words", () => {
    const events = fx.orders.map((o) => o.event as unknown as OrderEvent);
    const today = nyDate(NOW - 60_000);
    const rows = timeline(events.filter((e) => e.engine === "gap_hunter"), today);
    expect(rows.map((r) => r.words)).toEqual(["Intent received", "Order sent", "Filled", "Protected at the broker"]);
    expect(intentDay(intentId("gap_hunter", NOW, 1))).toBe(nyDate(NOW));
  });
  it("draws R levels from the entry and the resting stop, and not from a guess", () => {
    const l = ladder(engineState("gap_hunter") as never, 0)!;
    expect(l.risk).toBe(0.5);
    expect(l.rungs.map((r) => [r.label, r.price])).toEqual([["Stop", 10], ["Entry", 10.5], ["+1R", 11], ["+2R", 11.5], ["+3R", 12]]);
    const noStop = engineState("gap_hunter", { working_orders: [] });
    expect(ladder(noStop as never, 0)).toBeNull();
  });
});

describe("progress strip", () => {
  const events = fx.orders.map((o) => o.event as unknown as OrderEvent).filter((e) => e.engine === "gap_hunter");
  it("counts clean sessions in a row, and one not-clean session starts the count again", () => {
    const p = progressView(events);
    expect(p.needed).toBe(CLEAN_NEEDED);
    expect(p.marks).toHaveLength(4);
    expect(p.clean).toBe(4);
    const broken = events.filter((e) => !(e.event === "protected" && e.intent_id.includes(`-${nyDate(NOW - 2 * 86_400_000).replaceAll("-", "")}-`)));
    const p2 = progressView(broken);
    expect(p2.marks.filter((m) => m.mark === "not_clean")).toHaveLength(1);
    expect(p2.clean).toBe(2);
  });
  it("does not blame an exit or a flatten fill for being unprotected", () => {
    const exit = { ...events[2]!, intent_id: intentId("gap_hunter", NOW, 99), client_order_id: `${intentId("gap_hunter", NOW, 99)}-x1` } as OrderEvent;
    expect(progressView([exit]).marks[0]!.mark).toBe("clean");
  });
});

describe("R curve and the Trades rules", () => {
  it("accumulates, shades drawdown, skips a trade with no R", () => {
    const c = rCurve([{ day: "d1", r: 1 }, { day: "d2", r: -2 }, { day: "d3", r: null }, { day: "d4", r: 0.5 }]);
    expect(c.points.map((p) => p.cum)).toEqual([1, -1, -0.5]);
    expect(c.maxDd).toBe(-2);
    expect([c.wins, c.losses]).toEqual([2, 1]);
  });
  it("draws nothing under two booked trades, and counts booked trades only", () => {
    expect(MIN_TRADES).toBe(2);
    expect(drawableCurve([{ day: "d", r: 1 }])).toBeNull();
    expect(drawableCurve([{ day: "d", r: 1 }, { day: "d", r: 2, booked: false }])).toBeNull();
    expect(drawableCurve([{ day: "d", r: 1 }, { day: "d", r: 2 }])?.points).toHaveLength(2);
  });
  it("reads R from the api's booked trades, hands the charts no symbol, and skips a trade with no R", () => {
    const parsed = parseTrades(fx.trades)!;
    expect(parsed.trades).toHaveLength(5);
    expect(parsed.open).toBe(1);
    expect(parsed.trades[0]!.symbol).toBe("AAA");
    const t = tradesFromApi(parsed.trades);
    expect(JSON.stringify(t)).not.toMatch(/AAA|symbol/);
    expect(t.map((x) => x.r)).toEqual([1.2, -1, 0.6, 2.1, 0.4]); // oldest first
    expect(drawableCurve(t)?.points).toHaveLength(5);
    const noR = tradesFromApi(parsed.trades.map((x, i) => (i === 0 ? { ...x, r: null } : x)));
    expect(drawableCurve(noR)?.points).toHaveLength(4);
    expect(tradesFromApi([])).toEqual([]);
  });
  it("refuses a trades answer that does not fit", () => {
    expect(parseTrades({ trades: "x" })).toBeNull();
    expect(parseTrades({ trades: [{ intent_id: 1 }], open: 0, unpriced: 0 })?.trades).toEqual([]);
  });
});

describe("denylist", () => {
  it("finds a denied key at any depth, inside a raw JSON string too, and names paths only", () => {
    expect(findDenied({ a: { headlines: ["x"] } })).toEqual(["/a/headlines"]);
    expect(findDenied({ raw: JSON.stringify({ setup: "x" }) })).toEqual(["/raw~/setup"]);
    expect(findDenied({ ok: 1 })).toEqual([]);
  });
});

describe("service levels", () => {
  it("judges only the limits the plan states", () => {
    const quote = SLO_ROWS.find((r) => r.key === "quote_age_ms")!;
    expect(sloVerdict(quote, 1500, "gap_hunter")?.ok).toBe(true);
    expect(sloVerdict(quote, 2500, "gap_hunter")?.ok).toBe(false);
    expect(sloVerdict(quote, 2500, "options_clone")?.ok).toBe(true);
    expect(sloVerdict(quote, null, "gap_hunter")?.ok).toBe(false);
    expect(sloVerdict(SLO_ROWS.find((r) => r.key === "journal_lag_ms")!, 9999, "gap_hunter")).toBeNull();
  });
});

import { serverErrorLines } from "../e2e/server-errors";
import { parseHealth } from "@/lib/reads";

describe("#726 the server-error gate", () => {
  it("counts our error lines and Next's own failures, and not a failed api read", () => {
    const log = [
      '{"level":"warn","event":"api_read_failed","path":"/health","reason":"unavailable"}',
      '{"level":"error","event":"request_error","path":"/live","error":"TypeError: x"}',
      " ⨯ Error: boom",
      "ready",
    ].join("\n");
    expect(serverErrorLines(log)).toHaveLength(2);
    expect(serverErrorLines('{"level":"warn"}\nok')).toEqual([]);
  });
});

describe("health read", () => {
  it("keeps a check that does not fit as an unnamed check with Unknown status, and still draws the service", () => {
    const h = structuredClone(fx.health) as { services: { checks: unknown[] }[] };
    h.services[0]!.checks.push(null, { name: 5 });
    const p = parseHealth(h)!;
    expect(p.services[0]!.checks).toHaveLength(11);
    expect(p.services[0]!.checks!.slice(9).map((c) => c.status)).toEqual(["unknown", "unknown"]);
  });
});

describe("an age that is not known is never read as current (rule 7)", () => {
  it("counts unknown as stale, so no tile or badge shows protected or clear on it", () => {
    for (const ageS of [null, Number.NaN, -5]) expect(isStale(freshnessOf({ ageS }))).toBe(true);
    expect(isStale(freshnessOf({ ageS: 3 }))).toBe(false);
  });
  it("says the age is not known rather than late", () => {
    const fx = buildFixtures(NOW);
    const row = (fx.snapshots.options_clone?.snapshots as SnapshotRow[])[0] as SnapshotRow;
    const snap: SnapshotRow = { ...row, age_s: Number.NaN, stale: false };
    const h = hero({ snapshot: snap, kill: { state: null, unreadable: false } });
    expect(h.word).toBe("Snapshot age not known");
    expect(h.line).toContain("age is not known");
  });
});

describe("a stale source says why: late, or of an age not known", () => {
  it("never calls an unmeasured age late", () => {
    expect(staleReason(freshnessOf({ ageS: null }))).toBe("the snapshot's age is not known");
    expect(butStale(freshnessOf({ ageS: Number.NaN }))).toBe("but age not known");
    expect(staleReason(freshnessOf({ ageS: 45 }))).toBe("the snapshot is late");
    expect(butStale(freshnessOf({ ageS: 45 }))).toBe("but late");
  });
});

describe("protectionOf", () => {
  it("is protected only with the flag and a stop id", () => {
    expect(protectionOf({ protected_at_broker: true, stop_order_ids: ["s1"] })).toBe("protected");
  });
  it("is not confirmed when flagged with no stop id", () => {
    expect(protectionOf({ protected_at_broker: true, stop_order_ids: [] })).toBe("unconfirmed");
  });
  it("is bare without the flag, stop ids or not", () => {
    expect(protectionOf({ protected_at_broker: false, stop_order_ids: [] })).toBe("bare");
    expect(protectionOf({ protected_at_broker: false, stop_order_ids: ["s1"] })).toBe("bare");
  });
});
