import { describe, expect, it } from "vitest";
import { intentId, orderEvent } from "../fixtures/data";
import { funnel } from "@/lib/options-day";
import type { OrderEvent } from "@/lib/types";

// Core v0.4.0: an order event may carry `reason_codes`, every code execution journalled. A refusal after an
// unreadable-latch disarm is [DISARMED_LATCH, LATCH_UNREADABLE]: `reason_code` alone would miss the fault.
const NOW = Date.parse("2026-12-07T16:00:00Z");
const DAY = "2026-12-07";
const ev = (o: Record<string, unknown>) => orderEvent("options_clone", NOW - 3_600_000, 1, 7, o) as unknown as OrderEvent;
const id = intentId("options_clone", NOW, 7);

describe("D-032 follow-up: every reason code of a refusal is shown, and any fault marks the row", () => {
  it("with reason_codes: shows each code and marks the row Fault when any code is a fault", () => {
    const f = funnel([ev({ seq: 1, event: "rejected", client_order_id: `${id}-e1`, reason_code: "DISARMED_LATCH", reason_codes: ["DISARMED_LATCH", "LATCH_UNREADABLE"] })], DAY);
    const r = f.refusals[0]!;
    expect(r.codes).toEqual(["DISARMED_LATCH", "LATCH_UNREADABLE"]);
    expect(r.fault).toBe(true);
    expect(r.words).toMatch(/could not be read/i);
  });
  it("without reason_codes (an @1 event): reads reason_code alone, as before", () => {
    const f = funnel([ev({ seq: 1, event: "rejected", client_order_id: `${id}-e1`, reason_code: "LATCH_UNREADABLE" }), ev({ seq: 2, event: "rejected", client_order_id: `${id}-e1`, reason_code: "DISARMED_LATCH" })], DAY);
    expect(f.refusals.map((r) => r.codes)).toEqual([["LATCH_UNREADABLE"], ["DISARMED_LATCH"]]);
    expect(f.refusals.map((r) => r.fault)).toEqual([true, false]);
  });
});
