import { describe, expect, it } from "vitest";
import committed from "@/data/readiness.json";
import { MAX_ASK_USD, MAX_ENTRY_USD } from "@/lib/capital";
import { duration, expiryRules, fillsToday, funnel, isFault, legOf, occExpiry, positionFacts, refusalWords } from "@/lib/options-day";
import { COMMITTED_READINESS, parseReadiness, summarise } from "@/lib/readiness";
import type { EngineState, OrderEvent } from "@/lib/types";
import { engineState, intentId, orderEvent } from "../fixtures/data";

const NOW = Date.parse("2026-12-07T16:00:00Z"); // 11:00 New York
const DAY = "2026-12-07";
const ev = (o: Record<string, unknown>) => orderEvent("options_clone", NOW - 3_600_000, 1, 7, o) as unknown as OrderEvent;

describe("capital: the US$500 note (review finding C8)", () => {
  it("one entry commits at most 25% of 500, so one contract asks at most 1.25", () => {
    expect(MAX_ENTRY_USD).toBe(125);
    expect(MAX_ASK_USD).toBe(1.25);
  });
});

describe("options day: legs, funnel, refusals, fills", () => {
  const id = intentId("options_clone", NOW, 7);
  const events = [
    ev({ seq: 1, event: "intent_received", client_order_id: null }),
    ev({ seq: 2, event: "sent", client_order_id: `${id}-e1`, broker_order_id: "b-e" }),
    ev({ seq: 3, event: "fill", client_order_id: `${id}-e1`, broker_order_id: "b-e", qty_filled: 1, avg_price: 1.1 }),
    ev({ seq: 4, event: "protected", client_order_id: `${id}-p1`, broker_order_id: "b-stop" }),
    ev({ seq: 5, event: "rejected", client_order_id: `${id}-e2`, reason_code: "SIZE_ZERO" }),
    { ...ev({ seq: 6, event: "fill" }), intent_id: intentId("options_clone", NOW - 86_400_000, 8) },
  ];
  it("reads the leg from the client order id", () => {
    expect([legOf(`${id}-e1`), legOf(`${id}-p2`), legOf(`${id}-x1`), legOf(`${id}-f1`), legOf(null), legOf("nonsense")]).toEqual(["entry", "protect", "exit", "flatten", null, null]);
  });
  it("counts today's intents, entries sent and filled, and the refusals in words; another day's event is left out", () => {
    const f = funnel(events, DAY);
    expect(f).toMatchObject({ intents: 1, entriesSent: 1, entriesFilled: 1 });
    expect(f.refusals).toHaveLength(1);
    expect(f.refusals[0]!.words).toContain("US$1.25");
    expect(fillsToday(events, DAY)).toHaveLength(1);
  });
  it("never hides an unknown code, and words a latch", () => {
    expect(refusalWords("SOMETHING_NEW")).toContain("something new");
    expect(refusalWords("LATCH_DAY_LOSS")).toContain("day loss");
    expect(refusalWords(null)).toBe("No reason code was given.");
  });
  it("words LATCH_UNREADABLE (execution #48) as a fault, never as a dollar latch that was on", () => {
    const w = refusalWords("LATCH_UNREADABLE");
    expect(w).not.toMatch(/dollar latch was on/i);
    expect(w).toMatch(/could not be read/i);
    expect(w).toMatch(/fault/i);
    expect(isFault("LATCH_UNREADABLE")).toBe(true);
    expect(isFault("LATCH_DAY")).toBe(false);
    expect(isFault(null)).toBe(true);
    const id = intentId("options_clone", NOW, 7);
    const f = funnel([ev({ seq: 1, event: "intent_received", client_order_id: null }), ev({ seq: 2, event: "rejected", client_order_id: `${id}-e1`, reason_code: "LATCH_UNREADABLE" }), ev({ seq: 3, event: "rejected", client_order_id: `${id}-e1`, reason_code: "LATCH_DAY" })], DAY);
    expect(f.refusals.map((r) => r.fault)).toEqual([true, false]);
  });
  it("words CALENDAR_STALE (execution #45: no arming on a calendar not fetched today) in a plain sentence", () => {
    const w = refusalWords("CALENDAR_STALE");
    expect(w).not.toContain("no plain sentence");
    expect(w).toMatch(/calendar/i);
    expect(w).toMatch(/today/i);
  });
  it("finds the expiry in an OCC code", () => {
    expect(occExpiry("SPY261207C00600000")).toBe("2026-12-07");
    expect(occExpiry("bad")).toBeNull();
    expect(occExpiry(null)).toBeNull();
  });
  it("ties a position to its stop, its entry fill and its risk to the stop", () => {
    const state = engineState("options_clone", {
      positions: [{ asset_class: "option", symbol: "SPY", occ: "SPY261207C00600000", qty: 1, avg_price: 1.1, protected_at_broker: true, stop_order_ids: ["b-stop"] }],
      working_orders: [{ client_order_id: `${id}-p1`, broker_order_id: "b-stop", kind: "protect", side: "sell", type: "stop", qty: 1, limit_price: null, stop_price: 0.8, broker_status: "new" }],
    }) as unknown as EngineState;
    const f = positionFacts(state, 0, events, NOW);
    expect(f.stop).toBe(0.8);
    expect(f.riskUsd).toBe(30);
    expect(f.inTradeS).toBe(3600);
    expect(f.expiry).toBe(DAY);
    expect(duration(f.inTradeS)).toBe("1 h 00 min");
  });
  it("draws no stop and no time in trade from a guess", () => {
    const state = engineState("options_clone", {
      positions: [{ asset_class: "option", symbol: "SPY", occ: null, qty: 1, avg_price: 1.1, protected_at_broker: false, stop_order_ids: [] }],
    }) as unknown as EngineState;
    expect(positionFacts(state, 0, events, NOW)).toMatchObject({ stop: null, inTradeS: null, riskUsd: null });
  });
});

describe("readiness checklist", () => {
  it("the committed copy fits its shape and opens with work left to do", () => {
    expect(COMMITTED_READINESS).not.toBeNull();
    const s = summarise(COMMITTED_READINESS!);
    expect(s.total).toBeGreaterThan(9);
    expect(s.done).toBe(1); // only the owner ticks an item: options Level 2, verified 2026-12-05
    expect(s.current?.id).toBe("P3"); // P2 closed 2026-12-16
  });
  it("refuses a document with a bad row, markup or a denylisted key", () => {
    const bad = structuredClone(committed) as { checklist: Record<string, unknown>[] };
    bad.checklist[0]!.status = "maybe";
    expect(parseReadiness(bad)).toBeNull();
    const markup = structuredClone(committed) as { checklist: Record<string, unknown>[] };
    markup.checklist[0]!.next = "<script>x</script>";
    expect(parseReadiness(markup)).toBeNull();
    expect(parseReadiness({ ...committed, statement: "x" })).toBeNull();
  });
  it("carries no word the console may not ship", () => {
    expect(JSON.stringify(committed)).not.toMatch(/paper|\.\.\.[0-9A-Z]{3}|…[0-9A-Z]{3}|\d{4,}[A-Z]/i);
  });
});

describe("the expiry-day rules are measured back from the day's own close", () => {
  const at = (close: string | null) => expiryRules(close).map((r) => r.at);
  it("a full day, and a half day three hours earlier", () => {
    expect(at("16:00")).toEqual(["14:30", "14:45", "14:55"]);
    expect(at("13:00")).toEqual(["11:30", "11:45", "11:55"]);
  });
  it("gives no clock time when the close is not known, and still says how long before it each rule is", () => {
    expect(at(null)).toEqual([null, null, null]);
    expect(expiryRules(null).map((r) => r.minutesBeforeClose)).toEqual([90, 75, 65]);
  });
});
