import { describe, expect, it } from "vitest";
import { parseAudit, parseControlState, parseEdition, parseFocus, parseHealth, parseOrders, parseReports, parseSnapshots } from "@/lib/reads";
import { buildFixtures } from "../fixtures/data";

const fx = buildFixtures(Date.UTC(2026, 11, 1, 15, 0, 0));

describe("typed reads", () => {
  it("accept what the api sends", () => {
    expect(parseControlState(fx.control)).not.toBeNull();
    expect(parseHealth(fx.health)).not.toBeNull();
    expect(parseAudit(fx.audit)?.rows).toHaveLength(1);
    expect(parseSnapshots(fx.snapshots.gap_hunter)?.rows).toHaveLength(1);
    expect(parseReports({ reports: fx.reports.tca })?.rows).toHaveLength(1);
    expect(parseFocus(fx.focus)?.items.map((i) => i.symbol)).toEqual(["AAA", "MMM"]);
    expect(parseEdition(fx.edition)?.tickers[0]).toMatchObject({ symbol: "AAA", close: 10.6, atr14: 0.5, expectedMoveDay: 0.4, closeChip: "STRONG" });
  });
  it("skip and count unreadable rows instead of drawing them (#727)", () => {
    const bad = { events: [...fx.orders.slice(0, 2), { id: 5, event: { schema: "quantdesk/order_event@1", event: "nonsense" } }], next_before_id: null };
    const o = parseOrders(bad)!;
    expect(o.rows).toHaveLength(2);
    expect(o.skipped).toBe(1);
    const s = parseSnapshots({ snapshots: [...(fx.snapshots.gap_hunter as { snapshots: unknown[] }).snapshots, { broken: true }] })!;
    expect([s.rows.length, s.skipped]).toEqual([1, 1]);
  });
  it("reads research's days[] reports and the gate report, keeping figures and dropping tables", () => {
    const tca = parseReports({ reports: fx.reports.tca })!.rows[0]!;
    expect(tca.days).toHaveLength(3);
    expect(Object.keys(tca.days[0]!.values)).not.toContain("transitions");
    expect(tca.days[0]!.values.fill_rate_orders).toBe(0.9);
    const replay = parseReports({ reports: fx.reports.replay })!.rows[0]!;
    expect(replay.days[0]!.values.passed).toBe("yes");
    expect(replay.summary.verdict).toBe("insufficient");
    const gate = parseReports({ reports: fx.reports.gates })!.rows[0]!;
    expect(gate.days[0]!.values.clean_sessions).toBe(4);
    expect(parseReports({ reports: [{ nonsense: 1 }] })).toEqual({ rows: [], skipped: 1 });
  });
  it("refuse an edition that is not the contract, so no routine text is drawn", () => {
    const bad = structuredClone(fx.edition) as { edition: { tickers: Record<string, unknown>[] } };
    bad.edition.tickers[0]!.surprise = "free text";
    expect(parseEdition(bad)).toBeNull();
  });
  it("refuse a shape that does not fit, and an armed state with no record", () => {
    expect(parseControlState({})).toBeNull();
    expect(parseHealth({ as_of: "x" })).toBeNull();
    const c = structuredClone(fx.control) as { arms: { record: unknown }[] };
    c.arms[0]!.record = null;
    expect(parseControlState(c)).toBeNull();
  });
});
