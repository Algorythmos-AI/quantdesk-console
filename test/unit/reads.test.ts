import { describe, expect, it } from "vitest";
import snapshotSchema from "@contracts/snapshot.schema.json";
import { parseAudit, parseControlState, parseDeliveries, parseEdition, parseFocus, parseHealth, parseOrders, parseReports, parseSnapshots } from "@/lib/reads";
import { isAccountRef } from "@/lib/schemas";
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
  it("read the api's answer after a disarm (the newest row is a disarm record) as not armed, and why", () => {
    // api control.arm_state serves the newest arm *or disarm* row's record. Before this was read, any disarm (the
    // owner's, or execution's on a latch) made the whole control state invalid: every page "Not known", no account to
    // arm or disarm.
    const after = (over: Record<string, unknown> = {}, armed = false) => {
      const c = structuredClone(fx.control) as { arms: { account_ref: string; armed: boolean; record: unknown; seq: number | null }[] };
      const ref = c.arms[0]!.account_ref;
      c.arms[0]!.armed = armed;
      c.arms[0]!.record = { schema: "quantdesk/control@1", type: "disarm", account_ref: ref, reason_code: "LATCH", actor: "execution", ts: "2026-12-01T15:00:00Z", ...over };
      return c;
    };
    const ok = parseControlState(after());
    expect(ok).not.toBeNull();
    expect(ok!.arms[0]).toMatchObject({ armed: false, record: null, disarm: { reason_code: "LATCH", ts: "2026-12-01T15:00:00Z" } });
    expect(parseControlState(after({ reason_code: "OWNER" }))!.arms[0]!.disarm!.reason_code).toBe("OWNER");
    // Never drawn: armed with a disarm on top, a disarm for another account, an unknown reason, no time.
    expect(parseControlState(after({}, true))).toBeNull();
    expect(parseControlState(after({ account_ref: "live-other" }))).toBeNull();
    expect(parseControlState(after({ reason_code: "WHATEVER" }))).toBeNull();
    expect(parseControlState(after({ ts: undefined }))).toBeNull();
  });
  it("refuse a shape that does not fit, and an armed state with no record", () => {
    expect(parseControlState({})).toBeNull();
    expect(parseHealth({ as_of: "x" })).toBeNull();
    const c = structuredClone(fx.control) as { arms: { record: unknown }[] };
    c.arms[0]!.record = null;
    expect(parseControlState(c)).toBeNull();
  });
  it("an age below zero is not an age: the snapshot row is skipped and counted, the health read is invalid", () => {
    const snaps = structuredClone(fx.snapshots.options_clone) as { snapshots: { age_s: number }[] };
    expect(parseSnapshots(snaps)).toMatchObject({ skipped: 0 });
    expect(parseSnapshots(snaps)!.rows).toHaveLength(1);
    for (const bad of [-1, -0.001, -3600]) {
      snaps.snapshots[0]!.age_s = bad;
      expect(parseSnapshots(snaps)).toEqual({ rows: [], skipped: 1 });
    }
    snaps.snapshots[0]!.age_s = 0;
    expect(parseSnapshots(snaps)!.rows).toHaveLength(1);
    // The heartbeat's age is added to the snapshot's: a negative one is refused with its row as well.
    (snaps.snapshots[0] as unknown as { state: { slo: { heartbeat_age_s: number } } }).state.slo.heartbeat_age_s = -1;
    expect(parseSnapshots(snaps)).toEqual({ rows: [], skipped: 1 });
    const health = structuredClone(fx.health) as { services: { age_s: number | null }[] };
    expect(parseHealth(health)).not.toBeNull();
    health.services[0]!.age_s = -5;
    expect(parseHealth(health)).toBeNull();
    // No age at all is still "not sent", not a failure.
    health.services[0]!.age_s = null;
    expect(parseHealth(health)!.services[0]!.age_s).toBeNull();
  });

  it("an arming record that does not fit in full makes the control read invalid, and never throws", () => {
    type Rec = Record<string, unknown> & { budgets: unknown[] };
    const withRecord = (over: (rec: Rec) => void, armed = true) => {
      const c = structuredClone(fx.control) as unknown as { arms: { armed: boolean; record: Rec }[] };
      c.arms[0]!.armed = armed;
      over(c.arms[0]!.record);
      return c;
    };
    expect(parseControlState(withRecord(() => undefined))).not.toBeNull();
    const bad: ((rec: Rec) => void)[] = [
      (rec) => void (rec.budgets = [null]),
      (rec) => void (rec.budgets = [{ engine: "options_clone" }]),
      (rec) => void (rec.budgets = [{ engine: 7, usd: 100 }]),
      (rec) => void (rec.budgets = [{ engine: "options_clone", usd: -1 }]),
      (rec) => void (rec.budgets = [{ engine: "options_clone", usd: "100" }]),
      (rec) => void (rec.budgets = "none" as unknown as unknown[]),
      (rec) => void (rec.per_trade_max_loss_usd = null),
      (rec) => void (rec.per_day_max_loss_usd = "50"),
      (rec) => void (rec.per_week_max_loss_usd = -5),
      (rec) => void (rec.max_gross_usd = undefined),
      (rec) => void (rec.max_positions = 1.5),
      (rec) => void (rec.max_positions = null),
      (rec) => void delete rec.expires_at,
    ];
    for (const over of bad) {
      expect(() => parseControlState(withRecord(over))).not.toThrow();
      expect(parseControlState(withRecord(over))).toBeNull();
      // Not armed makes no difference: a record that is there is drawn, so it must fit.
      expect(parseControlState(withRecord(over, false))).toBeNull();
    }
  });

});

describe("account_ref is checked against core's $defs/account_ref pattern (R-console-1)", () => {
  const snapshotRow = (account_ref: unknown) => ({ ...(fx.snapshots.gap_hunter as { snapshots: Record<string, unknown>[] }).snapshots[0]!, account_ref });
  const auditRow = (account_ref: unknown) => ({ ...(fx.audit as { rows: Record<string, unknown>[] }).rows[0]!, seq: 2, account_ref });
  // Synthetic labels only: a run of four digits, an account tail, an upper-case word, an empty word.
  const BAD = ["live-1234", "live-...xyz", "live-…XYZ", "Live-Main", "l", ""];

  it("takes the pattern from the vendored snapshot contract, not from a copy", () => {
    const pattern = (snapshotSchema as { $defs: { account_ref: { pattern: string } } }).$defs.account_ref.pattern;
    const re = new RegExp(pattern, "u");
    for (const v of ["live-main", "acct-2", "a1", ...BAD]) expect(isAccountRef(v)).toBe(re.test(v));
    expect(isAccountRef(42)).toBe(false);
    expect(isAccountRef(null)).toBe(false);
  });
  it("renders a conforming ref", () => {
    const s = parseSnapshots({ snapshots: [snapshotRow("live-main")] })!;
    expect(s.rows.map((r) => r.account_ref)).toEqual(["live-main"]);
    expect(s.skipped).toBe(0);
    const a = parseAudit({ ...fx.audit, rows: [auditRow("live-main"), auditRow(null), auditRow(undefined)] })!;
    expect(a.rows.map((r) => r.account_ref)).toEqual(["live-main", null, null]);
    expect(a.skipped).toBe(0);
  });
  it("skips and counts a snapshot row whose ref holds four digits or an account tail, and never renders it", () => {
    for (const bad of BAD) {
      const s = parseSnapshots({ snapshots: [snapshotRow("live-main"), snapshotRow(bad)] })!;
      expect([s.rows.length, s.skipped]).toEqual([1, 1]);
      expect(s.rows.map((r) => r.account_ref)).toEqual(["live-main"]);
    }
  });
  it("skips and counts an audit row with such a ref", () => {
    for (const bad of BAD) {
      const a = parseAudit({ ...fx.audit, rows: [auditRow(bad), auditRow("live-main")] })!;
      expect([a.rows.length, a.skipped]).toEqual([1, 1]);
      expect(a.rows[0]!.account_ref).toBe("live-main");
    }
  });
  it("fails the whole read for an arm or a delivery with such a ref (a list drawn whole is not drawn in part)", () => {
    for (const bad of BAD) {
      const c = structuredClone(fx.control) as { arms: { account_ref: unknown }[] };
      c.arms[0]!.account_ref = bad;
      expect(parseControlState(c)).toBeNull();
      const r = structuredClone(fx.control) as { arms: { record: { account_ref: unknown } }[] };
      r.arms[0]!.record.account_ref = bad; // the arming record carries its own copy of the label
      expect(parseControlState(r)).toBeNull();
      const d = { deliveries: [{ id: "dlv-20261130-0001", symbol_ref_only: false, qty: 100, kind: "exercise", date: "2026-11-30", closed: false, account_ref: bad }], sources: [] };
      expect(parseDeliveries(d)).toBeNull();
      const src = { deliveries: [], sources: [{ account_ref: bad, as_of: "2026-12-01T14:59:57Z", stale: false, reported: true }] };
      expect(parseDeliveries(src)).toBeNull();
    }
    expect(parseDeliveries({ deliveries: [], sources: [{ account_ref: "live-main", as_of: "2026-12-01T14:59:57Z", stale: false, reported: true }] })?.sources).toHaveLength(1);
  });
});
