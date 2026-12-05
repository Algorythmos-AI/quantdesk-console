import { describe, expect, it } from "vitest";
import { positionFacts } from "@/lib/options-day";
import { parseCalendar, parseDecisions, parseDeliveries, parseSnapshots } from "@/lib/reads";
import type { EngineState } from "@/lib/types";
import { buildFixtures, engineState } from "../fixtures/data";

const fx = buildFixtures(Date.UTC(2026, 11, 1, 15, 0, 0));
const DLV = { id: "dlv-20261130-0001", symbol_ref_only: false, qty: 100, kind: "exercise", date: "2026-11-30", closed: false, account_ref: "live-main" };
const SRC = { account_ref: "live-main", as_of: "2026-12-01T14:59:57Z", age_s: 3, stale: false, reported: true };

describe("snapshot account figures (core 0.2.0)", () => {
  it("are read when sent and null when not", () => {
    expect(parseSnapshots(fx.snapshots.gap_hunter)!.rows[0]!.account).toEqual({ grossUsd: 10.5, brokerPositionCount: 1 });
    const old = structuredClone(fx.snapshots.gap_hunter) as { snapshots: Record<string, unknown>[] };
    delete old.snapshots[0]!.account;
    expect(parseSnapshots(old)!.rows[0]!.account).toEqual({ grossUsd: null, brokerPositionCount: null });
  });
});

describe("deliveries", () => {
  it("read by id, and refuse the whole list if any delivery carries a symbol", () => {
    expect(parseDeliveries({ deliveries: [DLV], sources: [SRC] })!.deliveries[0]!.id).toBe(DLV.id);
    expect(parseDeliveries({ deliveries: [{ ...DLV, symbol: "AAA" }], sources: [SRC] })).toBeNull();
    expect(parseDeliveries({ deliveries: [{ ...DLV, id: "AAA" }], sources: [SRC] })).toBeNull();
    expect(parseDeliveries({ deliveries: [DLV], sources: [{ ...SRC, reported: "yes" }] })).toBeNull();
  });
});

describe("decisions", () => {
  const body = { engine: "options_clone", day: "2026-12-01", source: "order_events", intents: 3, entries: 2, accepted: 1, filled: 1, refused: 2, refused_by_code: { SIZE_ZERO: 2 }, candidates: "not in snapshot", signals: "not in snapshot" };
  it("keep candidates and signals unknown while the api sends words for them", () => {
    expect(parseDecisions(body)).toMatchObject({ intents: 3, refusedByCode: { SIZE_ZERO: 2 }, candidates: null, signals: null });
    expect(parseDecisions({ ...body, candidates: 7 })!.candidates).toBe(7);
  });
  it("refuse counts that are not whole numbers and codes that are not codes", () => {
    expect(parseDecisions({ ...body, intents: -1 })).toBeNull();
    expect(parseDecisions({ ...body, refused_by_code: { "too dear": 1 } })).toBeNull();
  });
});

describe("calendar", () => {
  const cal = { schema: "quantdesk/calendar@1", as_of: "2026-11-30T10:00:00+00:00", from: "2026-12-24", to: "2026-12-25", days: [{ date: "2026-12-24", open: "2026-12-24T09:30:00-05:00", close: "2026-12-24T13:00:00-05:00", half_day: true }, { date: "2026-12-25", open: null, close: null, half_day: false }] };
  it("accepts core's calendar@1 and nothing else", () => {
    expect(parseCalendar(cal)).not.toBeNull();
    expect(parseCalendar({ ...cal, days: [{ ...cal.days[0], open: "09:30" }] })).toBeNull();
    expect(parseCalendar({ ...cal, schema: "quantdesk/calendar@2" })).toBeNull();
  });
});

describe("R now from execution's mark", () => {
  const st = (mark: number | null | undefined): EngineState => {
    const s = engineState("gap_hunter") as unknown as EngineState;
    const p = { ...s.positions[0]! } as Record<string, unknown>;
    if (mark === undefined) delete p.mark_price;
    else p.mark_price = mark;
    return { ...s, positions: [p as unknown as EngineState["positions"][number]] };
  };
  it("is the open P&L over the risk to the stop", () => {
    const f = positionFacts(st(11.5), 0, [], 0); // entry 10.50, stop 10.00, one share: 1R = US$0.50
    expect(f.riskUsd).toBe(0.5);
    expect(f.openPnlUsd).toBe(1);
    expect(f.rNow).toBe(2);
  });
  it("is unknown without a mark, never zero", () => {
    expect(positionFacts(st(null), 0, [], 0).rNow).toBeNull();
    expect(positionFacts(st(undefined), 0, [], 0).openPnlUsd).toBeNull();
  });
});
