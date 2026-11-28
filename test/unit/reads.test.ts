import { describe, expect, it } from "vitest";
import { parseAudit, parseControlState, parseHealth, parseOrders, parseReports, parseSnapshots } from "@/lib/reads";
import { buildFixtures } from "../fixtures/data";

const fx = buildFixtures(Date.UTC(2026, 11, 1, 15, 0, 0));

describe("typed reads", () => {
  it("accept what the api sends", () => {
    expect(parseControlState(fx.control)).not.toBeNull();
    expect(parseHealth(fx.health)).not.toBeNull();
    expect(parseAudit(fx.audit)?.rows).toHaveLength(1);
    expect(parseSnapshots(fx.snapshots.gap_hunter)?.rows).toHaveLength(1);
    expect(parseReports({ reports: fx.tca })?.rows).toHaveLength(3);
  });
  it("skip and count unreadable rows instead of drawing them (#727)", () => {
    const bad = { events: [...fx.orders.slice(0, 2), { id: 5, event: { schema: "quantdesk/order_event@1", event: "nonsense" } }], next_before_id: null };
    const o = parseOrders(bad)!;
    expect(o.rows).toHaveLength(2);
    expect(o.skipped).toBe(1);
    const s = parseSnapshots({ snapshots: [...(fx.snapshots.gap_hunter as { snapshots: unknown[] }).snapshots, { broken: true }] })!;
    expect([s.rows.length, s.skipped]).toEqual([1, 1]);
  });
  it("refuse a shape that does not fit, and an armed state with no record", () => {
    expect(parseControlState({})).toBeNull();
    expect(parseHealth({ as_of: "x" })).toBeNull();
    const c = structuredClone(fx.control) as { arms: { record: unknown }[] };
    c.arms[0]!.record = null;
    expect(parseControlState(c)).toBeNull();
  });
});
