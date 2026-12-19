import { describe, expect, it } from "vitest";
import { orderFacts } from "@/lib/live-view";
import { fillsToday, funnel } from "@/lib/options-day";
import { progressView } from "@/lib/progress-strip";
import { isOrderEvent, isSnapshotDoc } from "@/lib/schemas";
import { trimEvent } from "@/lib/stream-relay";
import type { OrderEvent } from "@/lib/types";
import { ACCOUNT, engineState, intentId, iso, orderEvent } from "../fixtures/data";

// Core v0.4.0 as execution #47 sends it. A refusal may carry `reason_codes`. A broker answer row (fill, partial_fill,
// cancel_confirmed, the broker's rejected) carries the broker's order in `raw`: never drawn and never sent to the
// browser. A broker-made OTO stop leg has no client order id of ours: its fill rows come with client_order_id null and
// the leg's broker id, and they are the trade's stop fill, never an orphan or an error. The broker id itself is never
// sent to the browser either: only that the row is a stop leg's.
const NOW = Date.parse("2026-12-07T16:00:00Z");
const DAY = "2026-12-07";
const id = intentId("options_clone", NOW, 7);
const RAW = JSON.stringify({ id: "b7f0c1d2-0000-4000-8000-00000000abcd", symbol: "ZZQX", filled_at: "2026-12-07T15:31:07.123456Z", status: "filled" });
const ev = (o: Record<string, unknown>) => orderEvent("options_clone", NOW - 3_600_000, 1, 7, o);
const entry = ev({ seq: 2, event: "fill", qty_filled: 1, avg_price: 1.2, client_order_id: `${id}-e1`, broker_order_id: "b-entry", raw: RAW });
const stop = ev({ seq: 3, event: "fill", qty_filled: 1, avg_price: 0.9, client_order_id: null, broker_order_id: "b7f0c1d2-0000-4000-8000-00000000s70p", broker_status: "filled", raw: RAW });
const NEVER = ["ZZQX", "filled_at", "b7f0c1d2", "b-entry", "raw", "broker", ACCOUNT];

describe("core 0.4.0 order events (execution #47)", () => {
  it("the contract takes reason_codes and a raw broker order on every broker answer row", () => {
    expect(isOrderEvent(ev({ event: "rejected", client_order_id: null, reason_code: "DISARMED_LATCH", reason_codes: ["DISARMED_LATCH", "LATCH_UNREADABLE"] }))).toBe(true);
    for (const event of ["fill", "partial_fill", "cancel_confirmed", "rejected"]) {
      const extra = event.endsWith("fill") ? { qty_filled: 1, avg_price: 1 } : event === "rejected" ? { reason_code: "BROKER_REJECTED", reason_codes: ["BROKER_REJECTED"] } : {};
      expect(isOrderEvent(ev({ event, raw: RAW, broker_order_id: "b-1", ...extra })), event).toBe(true);
    }
    expect(isOrderEvent(stop)).toBe(true);
  });

  it("a null-cid fill with a broker id is the trade's stop fill, not an entry and not an unknown leg", () => {
    const rows = fillsToday([entry, stop].map((e) => orderFacts({ ...(e as unknown as OrderEvent), id: 1 })), DAY);
    expect(rows.map((r) => r.leg)).toEqual(["entry", "protect"]);
    const f = funnel([entry, stop].map((e) => orderFacts({ ...(e as unknown as OrderEvent), id: 1 })), DAY);
    expect(f.entriesFilled).toBe(1);
    expect(f.refusals).toEqual([]);
  });

  it("a null-cid fill with no broker id names no order: its leg stays unknown", () => {
    const orphan = ev({ seq: 4, event: "fill", qty_filled: 1, avg_price: 0.9, client_order_id: null, broker_order_id: null });
    expect(fillsToday([orderFacts({ ...(orphan as unknown as OrderEvent), id: 1 })], DAY)[0]!.leg).toBeNull();
  });

  it("what a page draws from keeps the codes and the stop-leg mark, never raw or a broker id", () => {
    const facts = orderFacts({ ...(stop as unknown as OrderEvent), id: 9 });
    expect(facts.stop_leg).toBe(true);
    const refused = orderFacts({ ...(ev({ event: "rejected", client_order_id: null, reason_code: "DISARMED_LATCH", reason_codes: ["DISARMED_LATCH", "LATCH_UNREADABLE"], raw: RAW }) as unknown as OrderEvent), id: 10 });
    expect(refused.reason_codes).toEqual(["DISARMED_LATCH", "LATCH_UNREADABLE"]);
    for (const f of [facts, refused]) for (const never of NEVER) expect(JSON.stringify(f)).not.toContain(never);
  });

  it("the stream sends the same on, and never raw or a broker id", () => {
    const r = trimEvent({ id: "o5;s1", event: "order", data: JSON.stringify(stop) }, 1);
    expect(r.ok).toBe(true);
    const order = JSON.parse((r as { frame: string }).frame.split("data: ")[1]!).order as Record<string, unknown>;
    expect(order.stop_leg).toBe(true);
    for (const never of NEVER) expect((r as { frame: string }).frame).not.toContain(never);
    const codes = trimEvent({ id: "o6;s1", event: "order", data: JSON.stringify(ev({ event: "rejected", client_order_id: null, reason_code: "DISARMED_LATCH", reason_codes: ["DISARMED_LATCH", "LATCH_UNREADABLE"] })) }, 1);
    expect(JSON.parse((codes as { frame: string }).frame.split("data: ")[1]!).order.reason_codes).toEqual(["DISARMED_LATCH", "LATCH_UNREADABLE"]);
  });

  it("a snapshot is taken as @1 (no env) or @2 (env required), each against its own contract", () => {
    const base = { as_of: iso(NOW), account_ref: ACCOUNT, armed: false, arm_expires_at: null, kill_state: 0, engines: [engineState("options_clone")] };
    expect(isSnapshotDoc({ schema: "quantdesk/snapshot@1", ...base })).toBe(true);
    expect(isSnapshotDoc({ schema: "quantdesk/snapshot@2", env: "paper", ...base })).toBe(true);
    expect(isSnapshotDoc({ schema: "quantdesk/snapshot@2", ...base })).toBe(false);
    expect(isSnapshotDoc({ schema: "quantdesk/snapshot@1", env: "paper", ...base })).toBe(false);
    expect(isSnapshotDoc({ schema: "quantdesk/snapshot@2", env: "Paper", ...base })).toBe(false);
  });

  it("a session whose stop leg filled is still clean: the stop fill is not an unprotected entry, not a rejection", () => {
    const protectedRow = ev({ seq: 4, event: "protected", client_order_id: `${id}-p1`, broker_order_id: "b-stop" });
    const v = progressView([entry, protectedRow, stop] as unknown as OrderEvent[], 1);
    expect(v.marks.map((m) => m.reasons)).toEqual([[]]);
  });
});
