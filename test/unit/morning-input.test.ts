import { describe, expect, it } from "vitest";
import type { ApiResult } from "@/lib/api";
import { morningView } from "@/lib/morning";
import { AUDIT_ROWS, morningInput, type MorningReads } from "@/lib/morning-input";
import { parseAudit, parseControlState, parseHealth, parseSnapshots, parseTrades } from "@/lib/reads";
import { standingView } from "@/lib/standing-switch";
import type { Calendar, ControlState, Counted, HealthView, SnapshotRow, TradesView } from "@/lib/types";
import { ACCOUNT, buildFixtures, ENGINES, iso } from "../fixtures/data";
import { autoAnswer, KILLS_READ } from "../mock-api/auto";

// What the morning page takes from the reads the api serves today, on an invented week: Mon 8 to Fri 12 February are
// sessions, the weekend is closed and Mon the 15th is a holiday here. New York in winter (UTC-5).
type Day = Calendar["days"][number];
const day = (date: string, open: string | null = "09:30:00", close: string | null = "16:00:00"): Day => ({ date, open: open && `${date}T${open}-05:00`, close: close && `${date}T${close}-05:00`, half_day: false });
const DAYS: Day[] = [day("2027-02-08"), day("2027-02-09"), day("2027-02-10"), day("2027-02-11"), day("2027-02-12"), day("2027-02-13", null, null), day("2027-02-14", null, null), day("2027-02-15", null, null), day("2027-02-16")];
const at = (s: string) => Date.parse(s);
/** Tuesday, half an hour after the close: the night reported is Tuesday's session. */
const AFTER_CLOSE = at("2027-02-09T16:30:00-05:00");

const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, data, status: 200 });
const FAILED: ApiResult<never> = { ok: false, reason: "unavailable", status: 503, code: null };
const NONE_YET: ApiResult<never> = { ok: false, reason: "not_found", status: 404, code: "NO_SNAPSHOT" };

type Audit = NonNullable<ReturnType<typeof parseAudit>>;
const auditRow = (seq: number, ts: number, action: string, over: Partial<Audit["rows"][number]> = {}): Audit["rows"][number] => ({ seq, ts: iso(ts), actor: "owner", action, account_ref: ACCOUNT, scope: null, engine: null, ...over });
const audit = (rows: Audit["rows"]): ApiResult<Audit> => ok({ rows, skipped: 0, head: { seq: rows.length, hash: "a".repeat(64) }, window_ok: true });

const calendar = (days: Day[]): ApiResult<Calendar> => ok({ schema: "quantdesk/calendar@1", as_of: "2027-02-08T12:00:00Z", from: days[0]?.date ?? "2027-02-08", to: days.at(-1)?.date ?? "2027-02-08", days });

/** One engine's read, flat by default: no position, no order, and the broker holds nothing. */
function engineRead(nowMs: number, engine: string, over: (r: SnapshotRow) => void = () => undefined): ApiResult<Counted<SnapshotRow>> {
  const parsed = parseSnapshots(buildFixtures(nowMs).snapshots[engine])!;
  const row = parsed.rows[0]!;
  Object.assign(row.state, { positions: [], working_orders: [] });
  row.account = { grossUsd: 0, brokerPositionCount: 0 };
  over(row);
  return ok(parsed);
}
const HELD = { asset_class: "stock" as const, symbol: "AAA", occ: null, qty: 1, avg_price: 10.5, protected_at_broker: true, stop_order_ids: ["b-stop-1"] };
/** The broker's own count, as every row of the account carries it. */
const brokerHolds = (n: number) => (r: SnapshotRow) => {
  r.account = { grossUsd: n * 10.5, brokerPositionCount: n };
};
const holding = (r: SnapshotRow) => {
  r.state.positions = [HELD];
  brokerHolds(1)(r);
};

/** The desk's health with the api's own record of lost alerts, which the shared fixture leaves out. */
const healthy = (nowMs: number): HealthView => {
  const h = parseHealth(buildFixtures(nowMs).health)!;
  h.api.checks.push({ name: "page_record", status: "ok", code: null, observed_at: iso(nowMs) });
  return h;
};

/** Everything read and good at `nowMs`: armed at 15:30 New York of that day, flat, one trade closed that day. */
function reads(nowMs: number = AFTER_CLOSE, over: Partial<MorningReads> = {}): MorningReads {
  const fx = buildFixtures(nowMs);
  const trades = parseTrades({ trades: [{ intent_id: "qd-gap_hunter-20270209-00000000000000aa", engine: "gap_hunter", realised_usd: 0.2, r: 0.4, closed_at: "2027-02-09T11:00:00-05:00" }], open: 0, unpriced: 0 })!;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(nowMs);
  return {
    atMs: nowMs,
    control: ok(parseControlState(fx.control)!),
    audit: ok(parseAudit(fx.audit)!),
    engines: [...ENGINES],
    snapshots: Object.fromEntries(ENGINES.map((e) => [e, engineRead(nowMs, e)])),
    health: ok(healthy(nowMs)),
    trades: ok(trades),
    calendarAhead: calendar(DAYS.filter((d) => d.date >= today)),
    calendarBack: calendar(DAYS.filter((d) => d.date < today)),
    standing: { ok: true, view: standingView({}), asOf: iso(nowMs) },
    ...over,
  };
}
const control = (nowMs: number, change: (c: ControlState) => void): ApiResult<ControlState> => {
  const c = parseControlState(buildFixtures(nowMs).control)!;
  change(c);
  return ok(c);
};
const health = (nowMs: number, change: (h: HealthView) => void): ApiResult<HealthView> => {
  const h = healthy(nowMs);
  change(h);
  return ok(h);
};
const execution = (h: HealthView) => h.services.find((s) => s.service === "execution")!;
const kindOf = (r: MorningReads) => morningView(morningInput(r)).verdict.kind;

describe("what today's reads can say", () => {
  it("a good, flat night after the close: armed, one trade, nothing open, and still not known", () => {
    const input = morningInput(reads());
    expect(input.night).toEqual({ kind: "session", day: "2027-02-09", runningNow: false });
    expect(input.armRecordInControl).toEqual({ fact: "yes", day: "2027-02-09" });
    expect(input.stops).toEqual({ read: "yes", events: [] });
    expect(input.latches).toEqual([]);
    expect(input.trades).toEqual({ read: "yes", count: 1 });
    expect(input.account).toEqual({ positionsOpen: 0, withoutStop: 0, workingOrders: 0, fresh: "yes", brokerViewOk: "yes", openSeenBeforeClose: false });
    expect(input.pageKnownLost).toBe("no");
    const v = morningView(input);
    expect(v.verdict.kind).toBe("not_known");
    expect(v.rows.find((r) => r.key === "closed")!.chip.word).toBe("Yes");
  });

  it("marks what the api does not serve yet as not visible here, whatever the reads say", () => {
    for (const r of [reads(), reads(AFTER_CLOSE, { control: FAILED, health: FAILED, trades: FAILED })]) {
      const input = morningInput(r);
      expect(input.books).toEqual({ state: "not_visible" });
      expect(input.botFinished).toEqual({ fact: "not_visible", day: null });
      expect(input.armTakenUp).toEqual({ fact: "not_visible", day: null });
      expect(input.oneContractTest).toBe("not_visible");
      expect(input.whyNotArmed).toBeNull();
      expect(input.backupDay).toBeNull();
    }
  });
});

describe("never green from today's reads", () => {
  it("no combination of the reads is green or amber", () => {
    const times = [AFTER_CLOSE, at("2027-02-10T08:00:00-05:00"), at("2027-02-09T11:00:00-05:00"), at("2027-02-13T10:00:00-05:00"), at("2027-02-15T12:00:00-05:00"), at("2027-03-20T12:00:00-04:00")];
    const seen = new Set<string>();
    let n = 0;
    for (const now of times) {
      const base = reads(now);
      const armedAt = now - 3_600_000;
      const controls: ApiResult<ControlState>[] = [
        base.control,
        FAILED,
        control(now, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: null, disarm: null }])),
        control(now, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "OWNER", ts: iso(now - 60_000) } }])),
        control(now, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "RECONCILE_MISMATCH", ts: iso(now - 60_000) } }])),
        control(now, (c) => (c.kill.root = { state: 1, unreadable: false })),
        control(now, (c) => (c.as_of = iso(now - 600_000))),
      ];
      const audits: MorningReads["audit"][] = [base.audit, FAILED, audit([]), audit([auditRow(1, armedAt, "arm"), auditRow(2, now - 60_000, "disarm"), auditRow(3, now - 30_000, "kill", { account_ref: null, scope: "root" })])];
      const desks: MorningReads["snapshots"][] = [
        base.snapshots,
        { gap_hunter: engineRead(now, "gap_hunter", holding), options_clone: engineRead(now, "options_clone", brokerHolds(1)) },
        { ...base.snapshots, gap_hunter: engineRead(now, "gap_hunter", (r) => ((r.stale = true), (r.age_s = 400))) },
        { ...base.snapshots, gap_hunter: FAILED },
        { ...base.snapshots, gap_hunter: NONE_YET },
        { ...base.snapshots, options_clone: engineRead(now, "options_clone", (r) => (r.state.latches = ["LATCH_SELL_REFUSED"])) },
        {},
      ];
      const healths: MorningReads["health"][] = [
        base.health,
        FAILED,
        health(now, (h) => (execution(h).checks = execution(h).checks!.map((c) => (c.name === "broker_view" ? { ...c, status: "down", code: "BROKER_UNREADABLE" } : c)))),
        health(now, (h) => (execution(h).checks = execution(h).checks!.map((c) => (c.name === "pager" ? { ...c, status: "degraded", code: "PAGE_LOST" } : c)))),
      ];
      const tradeReads: MorningReads["trades"][] = [base.trades, FAILED, ok<TradesView>({ trades: [], open: 0, unpriced: 0, skipped: 0 })];
      const calendars: Pick<MorningReads, "calendarAhead" | "calendarBack">[] = [{ calendarAhead: base.calendarAhead, calendarBack: base.calendarBack }, { calendarAhead: base.calendarAhead, calendarBack: FAILED }, { calendarAhead: FAILED, calendarBack: base.calendarBack }];
      for (const c of controls)
        for (const a of audits)
          for (const snapshots of desks)
            for (const h of healths)
              for (const t of tradeReads)
                for (const cal of calendars) {
                  seen.add(kindOf({ ...base, control: c, audit: a, snapshots, health: h, trades: t, ...cal }));
                  n += 1;
                }
    }
    expect(n).toBeGreaterThan(40_000);
    expect(seen.has("green")).toBe(false);
    expect(seen.has("amber")).toBe(false);
    // Each of the other verdicts is reached: the sweep is not all one answer.
    expect([...seen].sort()).toEqual(["closed", "not_known", "owner_off", "red"]);
    expect(seen.has("unseen")).toBe(false);
  }, 60_000);
});

describe("arming is read from the control state and the audit list only", () => {
  it("a row of execution that says armed is not an arming record", () => {
    const none = control(AFTER_CLOSE, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: null, disarm: null }]));
    const r = reads(AFTER_CLOSE, { control: none, audit: audit([]) });
    expect(Object.values(r.snapshots).every((s) => s.ok && s.data.rows.every((x) => x.state.armed))).toBe(true);
    expect(morningInput(r).armRecordInControl.fact).toBe("no");
  });
  it("an arming made on another day is not this session's", () => {
    const old = at("2027-02-08T10:00:00-05:00");
    const r = reads(AFTER_CLOSE, { control: control(AFTER_CLOSE, (c) => Object.assign(c.arms[0]!, { armed: false, record: { ...c.arms[0]!.record!, issued_at: iso(old), expires_at: iso(old + 3_600_000) } })), audit: audit([auditRow(1, old, "arm")]) });
    expect(morningInput(r).armRecordInControl.fact).toBe("no");
  });
  it("an arm row of the audit list counts when a later disarm has taken the record's place", () => {
    const disarmed = control(AFTER_CLOSE, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "OWNER", ts: iso(AFTER_CLOSE - 60_000) } }]));
    const made = (time: string) => morningInput(reads(AFTER_CLOSE, { control: disarmed, audit: audit([auditRow(1, at(`2027-02-09T${time}:00-05:00`), "arm"), auditRow(2, AFTER_CLOSE - 60_000, "disarm")]) })).armRecordInControl;
    expect(made("09:40")).toEqual({ fact: "yes", day: "2027-02-09" });
    // One made before the open may have come to its own end before it, and that end went with the record.
    expect(made("09:00")).toEqual({ fact: "not_known", day: "2027-02-09" });
  });
  it("an arming made after the close is not the session's, and an old control state cannot say there was none", () => {
    const none = (c: ControlState) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: null, disarm: null }]);
    const late = audit([auditRow(1, at("2027-02-09T16:10:00-05:00"), "arm")]);
    expect(morningInput(reads(AFTER_CLOSE, { control: control(AFTER_CLOSE, none), audit: late })).armRecordInControl.fact).toBe("no");
    expect(morningInput(reads(AFTER_CLOSE, { control: control(AFTER_CLOSE, (c) => (none(c), (c.as_of = iso(AFTER_CLOSE - 600_000)))), audit: audit([]) })).armRecordInControl.fact).toBe("not_known");
  });
  describe("an arming that was over by the open is not the session's", () => {
    const T = (time: string, d = "09") => at(`2027-02-${d}T${time}:00-05:00`);
    const auto = { actor: "auto.standing" };
    type Ev = [t: number, action: string, over?: Partial<Audit["rows"][number]>];
    const list = (...evs: Ev[]) => audit([[T("08:00", "08"), "arm"] as Ev, ...evs].map(([t, action, over], i) => auditRow(i + 1, t, action, over)));
    /** The control state once a disarm is the account's newest row. */
    const off = (now: number, t: number, reason = "OWNER") => control(now, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 3, disarm: { reason_code: reason, ts: iso(t) } }]));
    /** The control state while an arming is the account's newest row, over or not. */
    const arming = (now: number, seq: number, from: number, until: number) => control(now, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: until > now, record: { ...c.arms[0]!.record!, issued_at: iso(from), expires_at: iso(until) }, seq, disarm: null }]));
    const QUIET = ok<TradesView>({ trades: [], open: 0, unpriced: 0, skipped: 0 });
    const factOf = (r: MorningReads) => morningInput(r).armRecordInControl.fact;
    /** The page once the api serves the rest of the night's record, and all of that is good. */
    const served = (r: MorningReads) => {
      const input = morningInput(r);
      const yes = { fact: "yes" as const, day: "2027-02-09" };
      return morningView({ ...input, books: { state: "read", day: "2027-02-09", result: "OK", mismatches: 0, orphans: 0 }, botFinished: yes, armTakenUp: yes }).verdict;
    };
    const begun: Ev[] = [[T("01:00"), "arm"], [T("02:00"), "disarm"], [T("07:30"), "standing_grant"]];

    it("armed by hand and disarmed before the open, then the automatic arming was refused: it did not arm", () => {
      const r = reads(AFTER_CLOSE, { audit: list(...begun, [T("09:50"), "auto_refused", auto]), control: off(AFTER_CLOSE, T("02:00")), trades: QUIET });
      expect(factOf(r)).toBe("no");
      expect(served(r)).toMatchObject({ kind: "amber", headline: "It did not arm", sentence: expect.stringMatching(/You switched trading off on .*\(Tue, Feb 9, 02:00 New York\)/) });
    });
    it("armed by hand and disarmed before the open, then the yes was withdrawn: it did not arm", () => {
      const r = reads(AFTER_CLOSE, { audit: list(...begun, [T("09:20"), "standing_revoke"]), control: off(AFTER_CLOSE, T("02:00")), trades: QUIET });
      expect(factOf(r)).toBe("no");
      expect(served(r)).toMatchObject({ kind: "amber", headline: "It did not arm", sentence: expect.stringMatching(/You switched trading off on .*\(Tue, Feb 9, 02:00 New York\)/) });
    });
    it("only a disarm of the same account that came after it, and by the open, ends it so", () => {
      const other = { account_ref: "paper-other" };
      expect(factOf(reads(AFTER_CLOSE, { audit: list([T("08:00"), "arm"], [T("09:00"), "disarm", other]), control: arming(AFTER_CLOSE, 2, T("08:00"), T("16:00")) }))).toBe("yes");
      expect(factOf(reads(AFTER_CLOSE, { audit: list([T("08:00"), "disarm"], [T("08:30"), "arm"]), control: arming(AFTER_CLOSE, 3, T("08:30"), T("16:00")) }))).toBe("yes");
      expect(factOf(reads(AFTER_CLOSE, { audit: list([T("08:00"), "arm"], [T("09:30"), "disarm"]), control: off(AFTER_CLOSE, T("09:30")) }))).toBe("no");
      expect(factOf(reads(AFTER_CLOSE, { audit: list([T("09:40"), "arm"], [T("11:00"), "disarm"]), control: off(AFTER_CLOSE, T("11:00")) }))).toBe("yes");
      // One disarmed early and one that the session had.
      expect(factOf(reads(AFTER_CLOSE, { audit: list(...begun, [T("09:50"), "arm", auto]), control: arming(AFTER_CLOSE, 5, T("09:50"), T("16:00")) }))).toBe("yes");
    });
    it("a control state older than the disarm does not bring the arming back", () => {
      expect(factOf(reads(AFTER_CLOSE, { audit: list(...begun), control: arming(T("01:30"), 2, T("01:00"), T("16:00")) }))).not.toBe("yes");
      // With no number to go by, the times say which came first.
      const unnumbered = arming(T("01:30"), 2, T("01:00"), T("16:00"));
      if (unnumbered.ok) unnumbered.data.arms[0]!.seq = null;
      expect(factOf(reads(AFTER_CLOSE, { audit: list(...begun), control: unnumbered }))).not.toBe("yes");
    });
    it("one whose own end came by the open is over too", () => {
      const a = list([T("01:00"), "arm"]);
      const r = reads(AFTER_CLOSE, { audit: a, control: arming(AFTER_CLOSE, 2, T("01:00"), T("09:00")), trades: QUIET });
      expect(factOf(r)).toBe("no");
      expect(served(r)).toMatchObject({ kind: "amber", headline: "It did not arm" });
      expect(factOf(reads(AFTER_CLOSE, { audit: a, control: arming(AFTER_CLOSE, 2, T("01:00"), T("09:30")) }))).toBe("no");
      expect(factOf(reads(AFTER_CLOSE, { audit: a, control: arming(AFTER_CLOSE, 2, T("01:00"), T("14:00")) }))).toBe("yes");
    });
    it("without the audit list the control state alone says that it armed, but never that it did not", () => {
      const alone = (from: number, until: number) => factOf(reads(AFTER_CLOSE, { audit: FAILED, control: arming(AFTER_CLOSE, 2, from, until) }));
      expect(alone(T("08:00"), T("16:00"))).toBe("yes");
      expect(alone(T("01:00"), T("09:00"))).toBe("not_known");
    });
    it("one made by hand before the open whose end is no longer served is not known: never told as armed", () => {
      // The next morning's arming has taken its place in the control state, and the list carries no end.
      const next = T("08:30", "10");
      const later = (first: Ev): MorningReads => reads(next, { audit: list(first, [T("08:00", "10"), "arm"]), control: arming(next, 3, T("08:00", "10"), T("16:00", "10")), trades: QUIET });
      expect(factOf(later([T("01:00"), "arm"]))).toBe("not_known");
      expect(served(later([T("01:00"), "arm"])).kind).toBe("not_known");
      // Made after the open, or by the api itself (it lasts until the close), it was in force in the session.
      expect(factOf(later([T("09:40"), "arm"]))).toBe("yes");
      expect(factOf(later([T("09:50"), "arm", auto]))).toBe("yes");
    });
    it("a kill that was set and cleared before the open does not end an arming by hand", () => {
      const a = list([T("01:00"), "arm"], [T("02:00"), "kill", { account_ref: null, scope: "root" }], [T("03:00"), "kill_clear", { account_ref: null, scope: "root" }]);
      expect(factOf(reads(AFTER_CLOSE, { audit: a, control: arming(AFTER_CLOSE, 2, T("01:00"), T("16:00")) }))).toBe("yes");
    });
  });
  it("is not known, never no, when the audit list could not be read or does not reach back over the session", () => {
    const none = control(AFTER_CLOSE, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: null, disarm: null }]));
    expect(morningInput(reads(AFTER_CLOSE, { control: none, audit: FAILED })).armRecordInControl.fact).toBe("not_known");
    const full = audit(Array.from({ length: 50 }, (_, i) => auditRow(50 - i, AFTER_CLOSE - i * 1000, "kill", { account_ref: null, scope: "root" })));
    expect(morningInput(reads(AFTER_CLOSE, { control: none, audit: full })).armRecordInControl.fact).toBe("not_known");
    expect(morningInput(reads(AFTER_CLOSE, { control: FAILED, audit: audit([]) })).armRecordInControl.fact).toBe("not_known");
  });
});

/** How many random weeks the stops are tried on; more by hand with WEEKS. */
const WEEKS = Number(process.env.WEEKS ?? 600);
describe("stops, kills and latches", () => {
  const disarmedBy = (reason: string, nowMs = AFTER_CLOSE) => control(nowMs, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: reason, ts: iso(nowMs - 60_000) } }]));
  it("a disarm by the desk itself is a fault, with its code", () => {
    const input = morningInput(reads(AFTER_CLOSE, { control: disarmedBy("JOURNAL_FAILURE") }));
    expect(input.stops.events).toContainEqual({ what: "disarm", by: "system", code: "JOURNAL_FAILURE", since: null });
    expect(morningView(input).verdict.kind).toBe("red");
  });
  it("the owner's disarm is the owner's stop only when the audit list shows an arming before it", () => {
    const armedFirst = audit([auditRow(1, at("2027-02-09T09:00:00-05:00"), "arm"), auditRow(2, AFTER_CLOSE - 60_000, "disarm")]);
    expect(morningInput(reads(AFTER_CLOSE, { control: disarmedBy("OWNER"), audit: armedFirst })).stops).toEqual({ read: "yes", events: [{ what: "disarm", by: "owner", openingRow: false, standing: true }] });
    // A standing yes given after the disarm writes no arm row: the disarm still reads as standing, and the desk can arm itself.
    const standing: MorningReads["standing"] = { ok: true, asOf: iso(AFTER_CLOSE), view: standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: true, granted_at: iso(AFTER_CLOSE - 30_000) }, { state: "on", reported_at: iso(AFTER_CLOSE - 1_000) }) }) };
    const said = morningView(morningInput(reads(AFTER_CLOSE, { control: disarmedBy("OWNER"), audit: armedFirst, standing }))).verdict.sentence;
    expect(said).toMatch(/^You switched trading off, and you have given a new yes since\. Automatic arming is on, so the desk may arm itself\. This page could not see/);
    expect(said).not.toMatch(/still off|no trade/);
  });
  it("an owner disarm with no arming before it may be the row a journal opens with: not counted, and not known", () => {
    for (const a of [audit([]), FAILED]) {
      const input = morningInput(reads(AFTER_CLOSE, { control: disarmedBy("OWNER"), audit: a }));
      expect(input.stops).toEqual({ read: "not_known", events: [] });
      expect(morningView(input).verdict.kind).toBe("not_known");
    }
    // On a closed day too: it is never read as the owner having switched trading off.
    const saturday = at("2027-02-13T10:00:00-05:00");
    expect(kindOf(reads(saturday, { control: disarmedBy("OWNER", saturday), audit: audit([]) }))).toBe("not_known");
  });
  it("a kill in force is the owner's only when the audit list says the owner set it", () => {
    const killed = control(AFTER_CLOSE, (c) => (c.kill.root = { state: 2, unreadable: false }));
    const by = (actor: string) => audit([auditRow(1, at("2027-02-09T09:00:00-05:00"), "arm"), auditRow(2, AFTER_CLOSE - 60_000, "kill", { actor, account_ref: null, scope: "root" })]);
    expect(morningInput(reads(AFTER_CLOSE, { control: killed, audit: by("owner") })).stops.events).toContainEqual({ what: "kill", by: "owner", engine: null, standing: true });
    // A name this page does not know is not known: it is neither the owner's nor blamed on anybody.
    expect(morningInput(reads(AFTER_CLOSE, { control: killed, audit: by("somebody") })).stops).toEqual({ read: "not_known", events: [] });
  });
  it("a kill nobody is on record for, or a kill file that cannot be read, is not known: never the owner's", () => {
    const killed = control(AFTER_CLOSE, (c) => (c.kill.engines.options_clone = { state: 1, unreadable: false, source: "engine" }));
    expect(morningInput(reads(AFTER_CLOSE, { control: killed })).stops).toEqual({ read: "not_known", events: [] });
    const unreadable = control(AFTER_CLOSE, (c) => (c.kill.root = { state: null, unreadable: true }));
    expect(morningInput(reads(AFTER_CLOSE, { control: unreadable })).stops.read).toBe("not_known");
  });
  it("a kill set and cleared before the open is not a stop of the session", () => {
    const drill = audit([auditRow(1, at("2027-02-09T07:00:00-05:00"), "kill", { account_ref: null, scope: "root" }), auditRow(2, at("2027-02-09T07:05:00-05:00"), "kill_clear", { account_ref: null, scope: "root" }), auditRow(3, at("2027-02-09T09:00:00-05:00"), "arm")]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: drill })).stops).toEqual({ read: "yes", events: [], told: [{ what: "kill", by: "owner", engine: null, at: iso(T9("07:00")), ended: "by_hand" }] });
  });
  const ROOT = { account_ref: null, scope: "root" };
  const T9 = (time: string) => at(`2027-02-09T${time}:00-05:00`);
  it("a kill or a disarm during the session is one, though it has ended since", () => {
    const during = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, T9("11:00"), "kill", ROOT), auditRow(3, T9("11:10"), "kill_clear", ROOT), auditRow(4, T9("11:30"), "disarm", { actor: "execution" }), auditRow(5, T9("12:00"), "arm")]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: during })).stops).toEqual({ read: "yes", events: [{ what: "kill", by: "owner", engine: null, standing: false }, { what: "disarm", by: "system", code: null, since: null, ended: true }] });
  });
  it("one the desk made and that was ended in the session does not hide a later one that still holds", () => {
    const desk = { actor: "execution" };
    const a = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, T9("11:00"), "disarm", desk), auditRow(3, T9("11:30"), "arm"), auditRow(4, T9("13:00"), "disarm", desk), auditRow(5, T9("13:05"), "disarm")]);
    const c = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 5, disarm: { reason_code: "OWNER", ts: iso(T9("13:05")) } }]));
    expect(morningInput(reads(AFTER_CLOSE, { audit: a, control: c })).stops.events).toContainEqual({ what: "disarm", by: "system", code: null, since: null });
  });
  it("a stop set before the open that lasted into the session is one", () => {
    const kill = audit([auditRow(1, T9("07:50"), "arm"), auditRow(2, T9("08:00"), "kill", ROOT), auditRow(3, T9("16:20"), "kill_clear", ROOT)]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: kill })).stops.events).toEqual([{ what: "kill", by: "owner", engine: null, standing: false }]);
    // The desk switched itself off before the open and was armed again only the next morning: nothing traded that day.
    const next = at("2027-02-10T08:30:00-05:00");
    const off = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, T9("09:20"), "disarm", { actor: "execution" }), auditRow(3, at("2027-02-10T08:00:00-05:00"), "arm")]);
    expect(kindOf(reads(next, { audit: off }))).toBe("red");
  });
  it("the desk switching itself off after the close is the night's too; a stop that ended before the open is not", () => {
    const next = at("2027-02-10T08:30:00-05:00");
    const after = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, T9("16:05"), "disarm", { actor: "execution" }), auditRow(3, at("2027-02-10T08:00:00-05:00"), "arm")]);
    expect(kindOf(reads(next, { audit: after }))).toBe("red");
    const early = audit([auditRow(1, T9("07:00"), "arm"), auditRow(2, T9("07:30"), "disarm", { actor: "execution" }), auditRow(3, T9("09:00"), "arm")]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: early })).stops).toEqual({ read: "yes", events: [], told: [{ what: "disarm", by: "system", engine: null, at: iso(T9("07:30")), ended: "by_hand" }] });
  });
  it("on the weekend, a fault of Friday's session is still a problem", () => {
    const fri = (time: string) => at(`2027-02-12T${time}:00-05:00`);
    const saturday = at("2027-02-13T10:00:00-05:00");
    const a = audit([auditRow(1, fri("09:00"), "arm"), auditRow(2, fri("11:00"), "disarm", { actor: "execution" }), auditRow(3, fri("11:30"), "arm")]);
    expect(kindOf(reads(saturday, { audit: a }))).toBe("red");
  });
  it("a disarm execution could not report to the api is read from its snapshot rows", () => {
    for (const now of [AFTER_CLOSE, at("2027-02-13T10:00:00-05:00")]) {
      const told = { gap_hunter: engineRead(now, "gap_hunter", (r) => (r.state.disarmed_codes = ["OWNER", "RECONCILE_MISMATCH"])), options_clone: engineRead(now, "options_clone") };
      const input = morningInput(reads(now, { snapshots: told }));
      expect(input.stops.events).toEqual([{ what: "disarm", by: "system", code: "RECONCILE_MISMATCH", since: "not_known" }]);
      expect(morningView(input).verdict.kind).toBe("red");
    }
  });
  it("an old disarm that still stands says its day", () => {
    const old = control(AFTER_CLOSE, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "LATCH", ts: "2027-02-03T15:00:00Z" } }]));
    expect(morningInput(reads(AFTER_CLOSE, { control: old })).stops.events).toContainEqual({ what: "disarm", by: "system", code: "LATCH", since: "2027-02-03" });
  });
  it("the owner's disarm on top of the desk's own does not hide it, on the night or on the weekend", () => {
    const both = (d: string) => (time: string) => at(`${d}T${time}:00-05:00`);
    for (const [d, now] of [["2027-02-09", AFTER_CLOSE], ["2027-02-12", at("2027-02-13T10:00:00-05:00")]] as const) {
      const T = both(d);
      const a = audit([auditRow(1, T("09:00"), "arm"), auditRow(2, T("11:00"), "disarm", { actor: "execution" }), auditRow(3, T("11:05"), "disarm")]);
      const c = control(now, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 3, disarm: { reason_code: "OWNER", ts: iso(T("11:05")) } }]));
      const input = morningInput(reads(now, { audit: a, control: c }));
      expect(input.stops.events).toContainEqual({ what: "disarm", by: "system", code: null, since: null });
      expect(morningView(input).verdict.kind).toBe("red");
    }
  });
  it("a fault still in the snapshot rows after an arming is one fault, with its day", () => {
    const fri = (time: string) => at(`2027-02-12T${time}:00-05:00`);
    const saturday = at("2027-02-13T10:00:00-05:00");
    const a = audit([auditRow(1, fri("09:00"), "arm"), auditRow(2, fri("11:00"), "disarm", { actor: "execution" }), auditRow(3, fri("11:30"), "arm")]);
    const told = { gap_hunter: engineRead(saturday, "gap_hunter", (r) => (r.state.disarmed_codes = ["RECONCILE_MISMATCH"])), options_clone: engineRead(saturday, "options_clone") };
    expect(morningInput(reads(saturday, { audit: a, snapshots: told })).stops.events).toEqual([{ what: "disarm", by: "system", code: "RECONCILE_MISMATCH", since: null }]);
  });
  it("a kill in force on one engine carries that engine's name to the page", () => {
    const c = control(AFTER_CLOSE, (x) => (x.kill.engines.gap_hunter = { state: 2, unreadable: false, source: "engine" }));
    const a = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, T9("16:10"), "kill", { account_ref: null, scope: "engine", engine: "gap_hunter" })]);
    const input = morningInput(reads(AFTER_CLOSE, { control: c, audit: a }));
    expect(input.stops).toEqual({ read: "yes", events: [{ what: "kill", by: "owner", engine: "gap_hunter", standing: true }] });
    expect(morningView(input).verdict.sentence).toMatch(/^You set the kill switch of Gap Hunter, and it is still on/);
  });
  it("a fault code that is still listed has the day of the one disarm that fits it, one that no arming has ended; with none or several it has no known day", () => {
    const coded = (rows: Parameters<typeof audit>[0], codes = ["LATCH", "OWNER"]) => {
      const told = { gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", (r) => (r.state.disarmed_codes = codes)), options_clone: engineRead(AFTER_CLOSE, "options_clone") };
      return morningInput(reads(AFTER_CLOSE, { audit: audit(rows), snapshots: told })).stops.events.filter((e) => e.by === "system");
    };
    const feb = (d: number, time = "10:00") => at(`2027-02-${String(d).padStart(2, "0")}T${time}:00-05:00`);
    const desk = { actor: "execution" };
    const undated = [{ what: "disarm", by: "system", code: "LATCH", since: "not_known" }];
    // Under the owner's own later disarm: told once, with its day.
    const under = [auditRow(1, feb(3, "09:00"), "arm"), auditRow(2, feb(3), "disarm", desk), auditRow(3, feb(4), "disarm")];
    expect(coded(under)).toEqual([{ ...undated[0], since: "2027-02-03" }]);
    // Two that fit, or two codes for one of them: which is which is not said.
    expect(coded([...under, auditRow(4, feb(5), "disarm", desk)])).toEqual(undated);
    expect(coded(under, ["LATCH", "JOURNAL_FAILURE"])).toEqual([undated[0], { ...undated[0], code: "JOURNAL_FAILURE" }]);
    // The one the control state tells of with its own code is that code's: the other code has the other row.
    const both = control(AFTER_CLOSE, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 3, disarm: { reason_code: "LATCH", ts: iso(feb(4)) } }]));
    const two = { gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", (r) => (r.state.disarmed_codes = ["LATCH", "JOURNAL_FAILURE"])), options_clone: engineRead(AFTER_CLOSE, "options_clone") };
    expect(morningInput(reads(AFTER_CLOSE, { audit: audit([...under.slice(0, 2), auditRow(3, feb(4), "disarm", desk)]), control: both, snapshots: two })).stops.events).toEqual([
      { ...undated[0], since: "2027-02-04" },
      { ...undated[0], code: "JOURNAL_FAILURE", since: "2027-02-03" },
    ]);
    // After armings the row of that day has ended, so it is never told with the old day.
    expect(coded([auditRow(1, feb(3, "09:00"), "arm"), auditRow(2, feb(3), "disarm", desk), auditRow(3, feb(4), "arm"), auditRow(4, feb(9, "09:00"), "arm")])).toEqual(undated);
    // One that began the day before and ended after the open is that same row: it is not told again.
    expect(coded([auditRow(1, feb(8, "09:00"), "arm"), auditRow(2, feb(8, "14:00"), "disarm", desk), auditRow(3, feb(9), "arm")])).toEqual(undated);
    // Of two that ended, the newest is the one the code can be: here the session's own.
    expect(coded([auditRow(1, feb(3, "09:00"), "arm"), auditRow(2, feb(3), "disarm", desk), auditRow(3, feb(4), "arm"), auditRow(4, feb(9, "11:00"), "disarm", desk), auditRow(5, feb(9, "11:30"), "arm")])).toEqual([{ ...undated[0], since: null }]);
  });
  it("a kill switch cleared after the open with no kill before it in the list is not known: it was on, and nothing says since when", () => {
    const saturday = at("2027-02-13T10:00:00-05:00");
    const fri = (time: string) => at(`2027-02-12T${time}:00-05:00`);
    const arm = auditRow(1, fri("09:00"), "arm");
    expect(morningInput(reads(saturday, { audit: audit([arm, auditRow(2, fri("12:00"), "kill_clear", ROOT)]) })).stops.read).toBe("not_known");
    // Another switch's kill does not explain it.
    const other = auditRow(2, fri("11:00"), "kill", { account_ref: null, scope: "engine", engine: "gap_hunter" });
    expect(morningInput(reads(saturday, { audit: audit([arm, other, auditRow(3, fri("12:00"), "kill_clear", ROOT)]) })).stops.read).toBe("not_known");
    // One that ended by the open says nothing of the session.
    expect(morningInput(reads(saturday, { audit: audit([auditRow(1, fri("08:00"), "kill_clear", ROOT), auditRow(2, fri("09:00"), "arm")]) })).stops).toEqual({ read: "yes", events: [] });
  });
  it("clearing one switch does not end the kill of another", () => {
    const engine = { account_ref: null, scope: "engine", engine: "gap_hunter" };
    // The root kill ended before the open; the engine's went on into the session.
    const a = audit([auditRow(1, T9("08:00"), "kill", engine), auditRow(2, T9("08:01"), "kill", ROOT), auditRow(3, T9("08:30"), "kill_clear", ROOT), auditRow(4, T9("09:00"), "arm"), auditRow(5, T9("12:00"), "kill_clear", engine)]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops).toEqual({ read: "yes", events: [{ what: "kill", by: "owner", engine: "gap_hunter", standing: false }], told: [{ what: "kill", by: "owner", engine: null, at: iso(T9("08:01")), ended: "by_hand" }] });
  });
  it("a kill that has ended, by a name this page does not know, is not known and never the owner's", () => {
    const a = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, T9("11:00"), "kill", { ...ROOT, actor: "somebody" }), auditRow(3, T9("11:10"), "kill_clear", ROOT)]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops).toEqual({ read: "not_known", events: [] });
  });
  describe("a stop from before the open, when the arming comes after it", () => {
    // An automatic arming is made after the open, so every stop of the evening before is still in force at the open.
    // Rows as the api serves them, read by the page's own parser: a row it dropped would make these tests worthless.
    const AUTO = "auto.standing";
    const MON = (time: string) => `2027-02-08T${time}:00-05:00`;
    const TUE = (time: string) => `2027-02-09T${time}:00-05:00`;
    const served = (...rows: [string, string, object?][]): ApiResult<Audit> => ok(parseAudit({ rows: rows.map(([ts, action, over], i) => ({ seq: i + 1, ts, actor: "owner", action, account_ref: ACCOUNT, payload: {}, ...over })).reverse(), head: { seq: rows.length, hash: "a".repeat(64) }, window_ok: true })!);
    const auto = { actor: AUTO };
    const desk = { actor: "execution" };
    const none = served([MON("08:00"), "arm"], [MON("18:05"), "standing_grant"], [TUE("09:50"), "arm", auto]);
    const whole = (r: MorningReads) => ({ ...morningInput(r), books: { state: "read" as const, day: "2027-02-09", result: "OK", mismatches: 0, orphans: 0 }, botFinished: { fact: "yes" as const, day: "2027-02-09" }, armTakenUp: { fact: "yes" as const, day: "2027-02-09" }, armRecordInControl: { fact: "yes" as const, day: "2027-02-09" } });
    const said = (a: ApiResult<Audit>, over: Partial<MorningReads> = {}) => morningView(whole(reads(AFTER_CLOSE, { audit: a, ...over })));

    it("one that a newer yes has replaced before the night's arming belongs to the night before", () => {
      const earlier: [string, ApiResult<Audit>][] = [
        ["his own disarm", served([MON("08:00"), "arm"], [MON("18:00"), "disarm"], [MON("18:05"), "standing_grant"], [TUE("09:50"), "arm", auto])],
        ["the desk's own, in Monday's session", served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [MON("18:05"), "standing_grant"], [TUE("09:50"), "arm", auto])],
        ["his kill, cleared after the open", served([MON("08:00"), "arm"], [MON("18:00"), "kill", ROOT], [TUE("09:35"), "kill_clear", ROOT], [TUE("09:40"), "standing_grant"], [TUE("09:50"), "arm", auto])],
        // The api arms by itself only under a yes, and every disarm ends one: that arming alone says that a newer was given.
        ["with no row of the yes", served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [TUE("09:50"), "arm", auto])],
      ];
      for (const [name, a] of earlier) {
        expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops, name).toEqual({ read: "yes", events: [] });
        expect(said(a).verdict, name).toEqual(said(none).verdict);
      }
      expect(said(none).verdict.kind).toBe("green");
    });
    it("his own disarm that was replaced on a night when nothing armed after all is not that night's either", () => {
      const mine = served([MON("08:00"), "arm"], [MON("18:00"), "disarm"], [MON("18:05"), "standing_grant"]);
      const own = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "OWNER", ts: MON("18:00") } }]));
      expect(morningInput(reads(AFTER_CLOSE, { audit: mine, control: own })).stops).toEqual({ read: "yes", events: [] });
    });
    it("a fault of the desk's that nothing has armed since stays named with its day, a newer yes or not, with the snapshots read or not", () => {
      const a = served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [MON("18:05"), "standing_grant"]);
      const c = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "LATCH", ts: MON("15:00") } }]));
      const listed = Object.fromEntries(ENGINES.map((e) => [e, engineRead(AFTER_CLOSE, e, (r) => (r.state.disarmed_codes = ["LATCH"]))]));
      for (const snapshots of [listed, Object.fromEntries(ENGINES.map((e) => [e, FAILED]))]) {
        const input = morningInput(reads(AFTER_CLOSE, { audit: a, control: c, snapshots }));
        expect(input.stops.events).toEqual([{ what: "disarm", by: "system", code: "LATCH", since: "2027-02-08" }]);
        expect(morningView(input).verdict).toMatchObject({ kind: "red", headline: expect.stringMatching(/because a safety latch tripped on Mon, Feb 8, and nothing has armed it since/) });
      }
      // Armed by hand only the next morning: it was still off for the whole of this session.
      const next = morningInput(reads(at("2027-02-10T08:30:00-05:00"), { audit: served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [MON("18:05"), "standing_grant"], ["2027-02-10T08:00:00-05:00", "arm"]) }));
      expect(next.stops.events).toEqual([{ what: "disarm", by: "system", code: null, since: "2027-02-08", ended: true }]);
      // Under a disarm of his own that the yes replaced, only the list tells of it.
      const under = served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [MON("16:30"), "disarm"], [MON("18:05"), "standing_grant"]);
      const his = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 3, disarm: { reason_code: "OWNER", ts: MON("16:30") } }]));
      expect(morningInput(reads(AFTER_CLOSE, { audit: under, control: his })).stops.events).toEqual([{ what: "disarm", by: "system", code: null, since: "2027-02-08" }]);
    });
    it("a yes before an arming by hand removes no stop that was on after the open: as without the yes", () => {
      const cases: [string, [string, string, object?][], [string, string], string][] = [
        ["his kill, cleared in the session", [[MON("18:00"), "kill", ROOT], [TUE("15:00"), "kill_clear", ROOT]], [TUE("15:02"), "standing_grant"], "not_known"],
        ["the desk's, on the morning itself", [[TUE("08:00"), "disarm", desk]], [TUE("15:00"), "standing_grant"], "red"],
        ["the desk's, on the morning itself, with a yes before the open", [[TUE("08:00"), "disarm", desk]], [TUE("08:05"), "standing_grant"], "red"],
        ["the desk's, of the day before", [[MON("15:00"), "disarm", desk]], [MON("18:05"), "standing_grant"], "not_known"],
        ["his disarm", [[MON("18:00"), "disarm"]], [TUE("10:00"), "standing_grant"], "not_known"],
      ];
      for (const [name, stop, yes, kind] of cases) {
        const start: [string, string][] = [[MON("08:00"), "arm"]];
        const byHand: [string, string][] = [[TUE("15:05"), "arm"]];
        const without = served(...start, ...stop, ...byHand);
        const withYes = served(...start, ...stop, yes, ...byHand);
        expect(morningInput(reads(AFTER_CLOSE, { audit: withYes })).stops, name).toEqual(morningInput(reads(AFTER_CLOSE, { audit: without })).stops);
        expect(said(withYes).verdict, name).toEqual(said(without).verdict);
        expect(said(withYes).verdict.kind, name).toBe(kind);
      }
    });
    it("an arming by hand that ended the stop is not undone by an automatic one later in the session", () => {
      const a = served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [TUE("09:40"), "arm"], [TUE("09:44"), "disarm"], [TUE("09:46"), "standing_grant"], [TUE("09:50"), "arm", auto]);
      expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops).toMatchObject({ read: "not_known", unplaced: [{ by: "system", day: "2027-02-08" }] });
    });
    it("a stop of the session's own New York day that a new yes replaced before the open is told that night in one sentence: the word and the colour stay", () => {
      const WHEN = "on Wed, Feb 10, 00:00 Sydney (Tue, Feb 9, 08:00 New York). A new yes was given after it, before the session armed.";
      const cases: [string, [string, string, object?][], string][] = [
        ["the desk's", [[TUE("08:00"), "disarm", desk]], "The desk switched trading off by itself"],
        ["his disarm", [[TUE("08:00"), "disarm"]], "You switched trading off"],
        ["his kill, cleared after the open", [[TUE("08:00"), "kill", ROOT], [TUE("09:35"), "kill_clear", ROOT]], "You set a kill switch"],
        ["by a name not known", [[TUE("08:00"), "disarm", { actor: "somebody" }]], "Trading was switched off"],
      ];
      const plain = said(none);
      for (const [name, stop, words] of cases) {
        const a = served([MON("08:00"), "arm"], ...stop, [TUE("09:40"), "standing_grant"], [TUE("09:50"), "arm", auto]);
        const v = said(a);
        expect(v, name).toEqual({ ...plain, verdict: { ...plain.verdict, sentence: `${plain.verdict.sentence} ${words} ${WHEN}` } });
        // Not in place of a fault either.
        expect(said(a, { snapshots: { gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", (r) => (r.state.latches = ["DAY"])), options_clone: engineRead(AFTER_CLOSE, "options_clone") } }).verdict, name).toMatchObject({ kind: "red", sentence: expect.stringContaining(`${words} ${WHEN}`) });
        // Monday's report, read while Tuesday's session runs, need not keep it.
        expect(morningView(morningInput(reads(at(TUE("12:00")), { audit: a }))).verdict.sentence, name).not.toContain(words);
      }
      // Nothing armed after all: his is told, and it is not said that the session armed.
      const unarmed = served([MON("08:00"), "arm"], [TUE("08:00"), "disarm"], [TUE("08:05"), "standing_grant"]);
      const off = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "OWNER", ts: TUE("08:00") } }]));
      expect(morningView(morningInput(reads(AFTER_CLOSE, { audit: unarmed, control: off }))).verdict.sentence).toMatch(/You switched trading off on Wed, Feb 10, 00:00 Sydney \(Tue, Feb 9, 08:00 New York\)\. A new yes was given after it, before the open\.$/);
      // The row a journal opens with is nobody's stop, and one of the evening before is told by the night before.
      for (const rows of [[[TUE("08:00"), "disarm"]], [[MON("08:00"), "arm"], [MON("18:00"), "disarm"]]] as [string, string][][]) expect(said(served(...rows, [TUE("08:05"), "standing_grant"], [TUE("09:50"), "arm", auto])).verdict).toEqual(plain.verdict);
      // A code its rows still list is a fault of its own, told once.
      const listed = { gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", (r) => (r.state.disarmed_codes = ["LATCH"])), options_clone: engineRead(AFTER_CLOSE, "options_clone") };
      const once = said(served([MON("08:00"), "arm"], [TUE("08:00"), "disarm", desk], [TUE("08:05"), "standing_grant"], [TUE("09:50"), "arm", auto]), { snapshots: listed }).verdict;
      expect(`${once.headline} ${once.sentence}`.match(/switched trading off by itself/g)).toHaveLength(1);
    });
    it("a yes that came only after the night does not take the stop off it, and the stop is told with its day", () => {
      const next = at("2027-02-10T08:30:00-05:00");
      for (const [actor, by] of [["owner", "owner"], ["execution", "system"]] as const) {
        const a = served([MON("08:00"), "arm"], [MON("18:00"), "disarm", { actor }], [TUE("18:00"), "standing_grant"], ["2027-02-10T08:00:00-05:00", "arm"]);
        const { stops } = morningInput(reads(next, { audit: a }));
        expect(stops).toMatchObject({ read: "yes", events: [{ what: "disarm", by, since: "2027-02-08" }] });
      }
      const old = morningView(morningInput(reads(next, { audit: served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], ["2027-02-10T08:00:00-05:00", "arm"]) })));
      expect(old.verdict.kind).toBe("red");
      expect(old.verdict.headline).toMatch(/on Mon, Feb 8, and the desk was still off for the whole of this session/);
      expect(old.verdict.headline).not.toMatch(/nothing has armed it since/);
    });
    it("one of a day before that an arming by hand ended in the session cannot be placed: not known, with its day, and never a problem", () => {
      const cases: [string, ApiResult<Audit>, RegExp][] = [
        ["the desk's", served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [TUE("10:30"), "arm"]), /The desk switched trading off by itself on Mon, Feb 8\b/],
        ["his disarm", served([MON("08:00"), "arm"], [MON("18:00"), "disarm"], [TUE("10:30"), "arm"]), /You switched trading off on Mon, Feb 8\b/],
        ["his kill", served([MON("08:00"), "arm"], [MON("18:00"), "kill", ROOT], [TUE("10:20"), "kill_clear", ROOT], [TUE("10:30"), "arm"]), /You set a kill switch on Mon, Feb 8\b/],
      ];
      for (const [name, a, words] of cases) {
        expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops, name).toMatchObject({ read: "not_known", events: [] });
        const v = said(a);
        expect(v.verdict.kind, name).toBe("not_known");
        expect(v.verdict.sentence, name).toMatch(words);
        expect(v.verdict.sentence, name).toMatch(/lasted into this session, and this page cannot say which night it belongs to/);
      }
    });
    it("one made in the session is that night's, whatever came after it", () => {
      const a = served([MON("08:00"), "arm"], [MON("18:05"), "standing_grant"], [TUE("09:50"), "arm", auto], [TUE("11:00"), "disarm", desk], [TUE("11:05"), "standing_grant"]);
      const off = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 4, disarm: { reason_code: "LATCH", ts: TUE("11:00") } }]));
      expect(said(a, { control: off }).verdict).toMatchObject({ kind: "red", headline: expect.stringMatching(/^The desk switched trading off by itself/) });
      const mine = served([MON("08:00"), "arm"], [TUE("09:30"), "disarm"], [TUE("09:40"), "standing_grant"], [TUE("09:50"), "arm", auto]);
      expect(morningInput(reads(AFTER_CLOSE, { audit: mine })).stops.events).toEqual([{ what: "disarm", by: "owner", openingRow: false, standing: false }]);
    });
    it("a yes given only after an arming by hand had ended the stop did not replace it", () => {
      const a = served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [TUE("09:50"), "arm"], [TUE("10:00"), "standing_grant"], [TUE("11:00"), "arm"]);
      expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops).toMatchObject({ read: "not_known", unplaced: [{ by: "system", day: "2027-02-08" }] });
    });
    it("the row a journal opens with is nobody's stop: not known, and never told as his", () => {
      const a = served([MON("18:00"), "disarm"], [TUE("10:30"), "arm"]);
      expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops).toEqual({ read: "not_known", events: [] });
    });
    it("a yes on another account replaces nothing", () => {
      const a = served([MON("08:00"), "arm"], [MON("15:00"), "disarm", desk], [MON("18:05"), "standing_grant", { account_ref: "paper-other" }], [TUE("10:30"), "arm"]);
      expect(morningInput(reads(AFTER_CLOSE, { audit: a })).stops.read).toBe("not_known");
    });
    it("a stop of his from a day before that still holds is told with its day", () => {
      const a = served([MON("08:00"), "arm"], [MON("18:00"), "disarm"]);
      const c = control(AFTER_CLOSE, (x) => (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "OWNER", ts: MON("18:00") } }]));
      const v = morningView(morningInput(reads(AFTER_CLOSE, { audit: a, control: c, standing: { ok: true, asOf: iso(AFTER_CLOSE), view: standingView({ kill: KILLS_READ, auto: autoAnswer() }) } })));
      expect(v.verdict.sentence).toMatch(/^You switched trading off on Mon, Feb 8, and it is still off\./);
    });
  });
  describe("each stop is told by the night of its own New York day", () => {
    const D = (d: number, time: string) => at(`2027-02-${String(d).padStart(2, "0")}T${time}:00-05:00`);
    const desk = { actor: "execution" };
    const auto = { actor: "auto.standing" };
    type Ev = [t: number, action: string, over?: object];
    const list = (...evs: Ev[]) => audit(evs.map(([t, action, over], i) => auditRow(i + 1, t, action, over)));
    /** A night on which every fact the api does not serve yet is good, so a stop that is missed reads green. */
    const good = (r: MorningReads) => {
      const input = morningInput(r);
      const day = input.night.kind === "session" ? input.night.day : null;
      const yes = { fact: "yes" as const, day };
      return morningView({ ...input, books: { state: "read", day: day ?? "", result: "OK", mismatches: 0, orphans: 0 }, botFinished: yes, armTakenUp: yes, armRecordInControl: yes });
    };
    const QUIET = ok<TradesView>({ trades: [], open: 0, unpriced: 0, skipped: 0 });
    const latched = (now: number, codes: string[], over: (r: SnapshotRow) => void = () => undefined) => ({ gap_hunter: engineRead(now, "gap_hunter", (r) => ((r.state.latches = codes), over(r))), options_clone: engineRead(now, "options_clone") });

    describe("made and ended before the open", () => {
      const AT8 = "on Wed, Feb 10, 00:00 Sydney (Tue, Feb 9, 08:00 New York)";
      const ENGINE = { account_ref: null, scope: "engine", engine: "gap_hunter" };
      const cases: [string, Ev[], string][] = [
        ["the desk's, armed again by hand", [[D(9, "08:00"), "disarm", desk], [D(9, "08:30"), "arm"]], `The desk switched trading off by itself ${AT8}. It was armed by hand after it, before the open.`],
        ["his, armed again by hand", [[D(9, "08:00"), "disarm"], [D(9, "08:30"), "arm"]], `You switched trading off ${AT8}. It was armed by hand after it, before the open.`],
        ["by a name not known", [[D(9, "08:00"), "disarm", { actor: "somebody" }], [D(9, "08:30"), "arm"]], `Trading was switched off ${AT8}. It was armed by hand after it, before the open.`],
        ["his kill, lifted and armed by hand", [[D(9, "08:00"), "kill", ROOT], [D(9, "08:10"), "kill_clear", ROOT], [D(9, "08:30"), "arm"]], `You set a kill switch ${AT8}. It was armed by hand after it, before the open.`],
        ["his kill, lifted, a yes, armed by itself", [[D(9, "08:00"), "kill", ROOT], [D(9, "08:10"), "kill_clear", ROOT], [D(9, "08:30"), "standing_grant"], [D(9, "09:50"), "arm", auto]], `You set a kill switch ${AT8}. A new yes was given after it, before the session armed.`],
        ["his kill, lifted under an arming that stood", [[D(9, "07:00"), "arm"], [D(9, "08:00"), "kill", ENGINE], [D(9, "08:10"), "kill_clear", ENGINE]], `You set the kill switch of Gap Hunter ${AT8}. It was lifted before the open.`],
        ["his kill, lifted, and armed by hand only after the open", [[D(9, "07:00"), "arm"], [D(9, "08:00"), "kill", ENGINE], [D(9, "08:10"), "kill_clear", ENGINE], [D(9, "10:30"), "arm"]], `You set the kill switch of Gap Hunter ${AT8}. It was lifted before the open.`],
      ];
      it.each(cases)("%s: that night says it in one sentence, and its word and colour stay", (_name, evs, words) => {
        const plain = good(reads(AFTER_CLOSE, { audit: list([D(8, "08:00"), "arm"], [D(9, "08:30"), "arm"]) })).verdict;
        expect(plain.kind).toBe("green");
        const a = list([D(8, "08:00"), "arm"], ...evs);
        expect(good(reads(AFTER_CLOSE, { audit: a })).verdict).toEqual({ ...plain, sentence: `${plain.sentence} ${words}` });
        // Neither the night before nor the night after tells it.
        for (const now of [D(9, "12:00"), D(10, "17:00")]) expect(good(reads(now, { audit: a })).verdict.sentence).not.toContain(words);
      });
      it("one of the evening before stays with the night that tells it", () => {
        const a = list([D(8, "08:00"), "arm"], [D(8, "18:00"), "disarm", desk], [D(9, "08:30"), "arm"]);
        expect(good(reads(D(9, "09:00"), { audit: a, trades: QUIET })).verdict.headline).toMatch(/^The desk switched trading off by itself/);
        expect(good(reads(AFTER_CLOSE, { audit: a })).verdict.sentence).not.toMatch(/switched trading off/);
      });
      it("two in one minute are one sentence", () => {
        for (const who of [{}, desk]) {
          const { sentence } = good(reads(AFTER_CLOSE, { audit: list([D(8, "08:00"), "arm"], [D(9, "08:00"), "disarm", who], [D(9, "08:00") + 2000, "disarm", who], [D(9, "08:30"), "arm"]) })).verdict;
          expect(sentence.match(/switched trading off/g)).toHaveLength(1);
        }
      });
    });

    describe("a kill that was ended on the server leaves no row of its end", () => {
      const WORDS = "You set a kill switch on Tue, Feb 9, 03:00 Sydney (Mon, Feb 8, 11:00 New York). It was ended on the server, and when is not known.";
      const during: Ev[] = [[D(8, "08:00"), "arm"], [D(8, "11:00"), "kill", ROOT]];
      it("it is told, and the stops are not known: never green, never silent", () => {
        for (const evs of [during, [...during, [D(8, "15:00"), "standing_grant"]] as Ev[]]) {
          const r = reads(D(8, "17:00"), { audit: list(...evs), trades: QUIET });
          expect(morningInput(r).stops.read).toBe("not_known");
          const v = good(r).verdict;
          expect(v.kind).toBe("not_known");
          expect(v.sentence).toContain(WORDS);
        }
        const engine = good(reads(D(8, "17:00"), { audit: list(during[0]!, [D(8, "11:00"), "kill", { account_ref: null, scope: "engine", engine: "gap_hunter", actor: "somebody" }]), trades: QUIET })).verdict;
        expect(engine).toMatchObject({ kind: "not_known", sentence: expect.stringContaining("The kill switch of Gap Hunter was set on") });
        // After the close, and from the evening before with nothing since: told as well.
        expect(good(reads(D(8, "20:00"), { audit: list(during[0]!, [D(8, "17:00"), "kill", ROOT]), trades: QUIET })).verdict).toMatchObject({ kind: "not_known", sentence: expect.stringContaining("ended on the server") });
        expect(good(reads(AFTER_CLOSE, { audit: list(...during) })).verdict).toMatchObject({ kind: "not_known", sentence: expect.stringContaining(WORDS) });
      });
      it("a yes or an arming says that no kill was on by then: one before the open puts it before this session", () => {
        for (const by of ["standing_grant", "arm"]) expect(morningInput(reads(AFTER_CLOSE, { audit: list(...during, [D(9, "08:30"), by], [D(9, "09:50"), "arm", auto]) })).stops).toEqual({ read: "yes", events: [] });
        // On the morning itself it is told as any other of that morning.
        const own = morningInput(reads(AFTER_CLOSE, { audit: list(during[0]!, [D(9, "08:00"), "kill", ROOT], [D(9, "08:30"), "arm"]) })).stops;
        expect(own).toEqual({ read: "yes", events: [], told: [{ what: "kill", by: "owner", engine: null, at: iso(D(9, "08:00")), ended: "by_hand" }] });
      });
      it("a control state older than the kill, or one that does not list its engine, does not say that it has ended", () => {
        const older = control(D(8, "11:00") + 5_000, (c) => (c.as_of = iso(D(8, "11:00") - 5_000)));
        const v = morningInput(reads(D(8, "11:00") + 5_000, { control: older, audit: list(...during), calendarBack: calendar([{ ...DAYS[0]!, date: "2027-02-07" }]) }));
        expect(JSON.stringify(v.stops)).not.toContain("server");
        const evening = D(8, "17:00");
        const before = control(evening, (c) => (c.as_of = iso(evening - 5_000)));
        expect(morningInput(reads(evening + 5_000, { control: before, audit: list(during[0]!, [evening, "kill", ROOT]) })).stops).toEqual({ read: "not_known", events: [] });
        // A folder that cannot be read says nothing of any file in it.
        const shut = control(D(8, "17:00"), (c) => { c.kill.root = { state: 1, unreadable: true }; for (const e of ENGINES) c.kill.engines[e] = { state: 1, unreadable: true, source: "root" }; });
        const engine = list(during[0]!, [D(8, "11:00"), "kill", { account_ref: null, scope: "engine", engine: "gap_hunter" }]);
        expect(morningInput(reads(D(8, "17:00"), { control: shut, audit: engine })).stops).toEqual({ read: "not_known", events: [] });
        // Nor is his kill said to be still on when another of the same night is on top of it: whose file it is now is not known.
        const onTop = control(D(8, "17:00"), (c) => { c.kill.root = { state: 1, unreadable: false }; for (const e of ENGINES) c.kill.engines[e] = { state: 1, unreadable: false, source: "root" }; });
        expect(morningInput(reads(D(8, "17:00"), { control: onTop, audit: list(...during, [D(8, "13:00"), "kill", { ...ROOT, actor: "somebody" }]) })).stops).toEqual({ read: "not_known", events: [] });
        const gone = morningInput(reads(D(8, "17:00"), { audit: list(during[0]!, [D(8, "11:00"), "kill", { account_ref: null, scope: "engine", engine: "another" }]) })).stops;
        expect(gone).toEqual({ read: "not_known", events: [] });
      });
    });

    describe("a report read on the day after", () => {
      const NOON = D(9, "12:00");
      const MORNING = D(9, "09:00");
      const start: Ev[] = [[D(8, "08:00"), "arm"]];
      const off = (now: number, reason: string, ts: number) => control(now, (c) => (c.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 9, disarm: { reason_code: reason, ts: iso(ts) } }]));
      const killed = (now: number) => control(now, (c) => { c.kill.root = { state: 1, unreadable: false }; for (const e of ENGINES) c.kill.engines[e] = { state: 1, unreadable: false, source: "root" }; });
      const cases: [string, (now: number) => Partial<MorningReads>, RegExp][] = [
        ["the desk's own disarm", (now) => ({ audit: list(...start, [D(9, "08:00"), "disarm", desk]), control: off(now, "JOURNAL_FAILURE", D(9, "08:00")) }), /the desk switched trading off by itself because its journal failed on .*\(Tue, Feb 9, 08:00 New York\), and nothing has armed it since\./],
        ["the desk's own, with only the snapshot rows to name its cause", (now) => ({ audit: list(...start, [D(9, "08:00"), "disarm", desk], [D(9, "08:05"), "disarm"]), control: off(now, "OWNER", D(9, "08:05")), snapshots: { gap_hunter: engineRead(now, "gap_hunter", (r) => (r.state.disarmed_codes = ["CLOCK_SKEW"])), options_clone: engineRead(now, "options_clone") } }), /the desk switched trading off by itself because its clock is off on .*08:00 New York.*you switched trading off on .*08:05 New York/],
        ["his disarm", (now) => ({ audit: list(...start, [D(9, "08:00"), "disarm"]), control: off(now, "OWNER", D(9, "08:00")) }), /you switched trading off on .*\(Tue, Feb 9, 08:00 New York\), and nothing has armed it since\./],
        ["his kill", (now) => ({ audit: list(...start, [D(9, "08:00"), "kill", ROOT]), control: killed(now) }), /you set a kill switch on .*\(Tue, Feb 9, 08:00 New York\), and it is still on\./],
        ["a kill by a name not known", (now) => ({ audit: list(...start, [D(9, "08:00"), "kill", { ...ROOT, actor: "somebody" }]), control: killed(now) }), /a kill switch was set on .*and it is still on\./],
        ["the loss limit for the day", (now) => ({ snapshots: latched(now, ["DAY"]) }), /a safety latch is on: the loss limit for the day is on, as read on .*\(Tue, Feb 9, /],
        ["the loss limit of trades that move together", (now) => ({ snapshots: latched(now, ["CORRELATED"]) }), /a safety latch is on: .*, as read on /],
        ["an engine's own loss limit", (now) => ({ snapshots: latched(now, ["LATCH_ENGINE"]) }), /a safety latch is on: an engine reached its own loss limit, as read on /],
      ];
      it.each(cases)("%s made today is told as of now, with its time, and changes neither the word nor the colour", (_name, over, words) => {
        for (const now of [MORNING, NOON]) {
          const plain = good(reads(now, { audit: list(...start), trades: QUIET }));
          const r = reads(now, { audit: list(...start), trades: QUIET, ...over(now) });
          const v = { ...good(r), input: morningInput(r) };
          expect({ ...v.verdict, sentence: "" }).toEqual({ ...plain.verdict, sentence: "" });
          expect(v.verdict.sentence.startsWith(`${plain.verdict.sentence} Now, and no part of this night: `)).toBe(true);
          expect(v.verdict.sentence).toMatch(words);
          // Each thing once, wherever else the reads tell of it.
          expect(v.input.now!.map((n) => n.at)).toEqual([...new Set(v.input.now!.map((n) => n.at))]);
        }
        expect(good(reads(MORNING, { audit: list(...start), trades: QUIET, ...over(MORNING) })).verdict.kind).toBe("green");
      });
      it("the row a journal may open with is not told as a stop of his", () => {
        const first = list([D(9, "08:00"), "disarm"]);
        expect(good(reads(MORNING, { audit: first, control: off(MORNING, "OWNER", D(9, "08:00")), trades: QUIET })).verdict.sentence).not.toMatch(/switched trading off/);
      });
      it("one that is over by the time of the read is left to its own night", () => {
        const a = list(...start, [D(9, "07:30"), "disarm", desk], [D(9, "08:30"), "arm"]);
        expect(good(reads(MORNING, { audit: a, trades: QUIET })).verdict).toEqual(good(reads(MORNING, { audit: list(...start), trades: QUIET })).verdict);
        const yes = list(...start, [D(9, "07:30"), "disarm"], [D(9, "08:30"), "standing_grant"]);
        expect(good(reads(MORNING, { audit: yes, control: off(MORNING, "OWNER", D(9, "07:30")), trades: QUIET })).verdict.sentence).not.toMatch(/switched trading off/);
      });
      it("a stop of the night itself is not hidden by one of the day after on top of it", () => {
        const under = list(...start, [D(8, "11:00"), "disarm", desk], [D(9, "08:00"), "disarm"]);
        expect(good(reads(MORNING, { audit: under, control: off(MORNING, "OWNER", D(9, "08:00")), trades: QUIET })).verdict).toMatchObject({ kind: "red", headline: expect.stringMatching(/^The desk switched trading off by itself/), sentence: expect.stringMatching(/Now, and no part of this night: you switched trading off/) });
        for (const [actor, kind] of [["owner", "owner_off"], ["somebody", "not_known"]] as const) {
          const evening: Ev[] = [...start, [D(8, "17:30"), "disarm", { actor }]];
          for (const [evs, c] of [[evening, off(MORNING, "OWNER", D(8, "17:30"))], [[...evening, [D(9, "08:00"), "disarm", desk]], off(MORNING, "LATCH", D(9, "08:00"))]] as [Ev[], ApiResult<ControlState>][]) expect(good(reads(MORNING, { audit: list(...evs), control: c, trades: QUIET })).verdict.kind, actor).toBe(kind);
        }
        // Under the whole desk's kill of the day after, the api says whether the engine he stopped on the night still has a file of its own.
        const engine = list(...start, [D(8, "11:00"), "kill", { account_ref: null, scope: "engine", engine: "gap_hunter" }], [D(9, "08:00"), "kill", ROOT]);
        const its = control(MORNING, (c) => { c.kill.root = { state: 1, unreadable: false }; for (const e of ENGINES) c.kill.engines[e] = { state: 1, unreadable: false, source: e === "gap_hunter" ? "root+engine" : "root" }; });
        expect(good(reads(MORNING, { audit: engine, control: its, trades: QUIET })).verdict).toMatchObject({ kind: "owner_off", headline: "You set the kill switch of Gap Hunter" });
        expect(good(reads(MORNING, { audit: engine, control: killed(MORNING), trades: QUIET })).verdict).toMatchObject({ kind: "not_known", sentence: expect.stringMatching(/You set the kill switch of Gap Hunter on .*It was ended on the server/) });
        const twice = list(...start, [D(8, "11:00"), "kill", ROOT], [D(9, "08:00"), "kill", ROOT]);
        expect(good(reads(MORNING, { audit: twice, control: killed(MORNING), trades: QUIET })).verdict).toMatchObject({ kind: "owner_off", headline: "You set a kill switch" });
      });
      it("a stop of today that ends the yes he gave after his own does not bring his own back", () => {
        const his: Ev[] = [...start, [D(8, "10:00"), "disarm"], [D(8, "11:00"), "standing_grant"]];
        const wasOff = good(reads(MORNING, { audit: list(...his), control: off(MORNING, "OWNER", D(8, "10:00")), trades: QUIET, standing: { ok: true, asOf: iso(MORNING), view: standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: true, granted_at: iso(D(8, "11:00")) }, { state: "on", reported_at: iso(MORNING - 20_000) }) }) } })).verdict;
        expect(wasOff).toMatchObject({ kind: "own_stop" });
        const autoOff: MorningReads["standing"] = { ok: true, asOf: iso(MORNING), view: standingView({ kill: KILLS_READ, auto: autoAnswer({}, { state: "off" }) }) };
        for (const [evs, c] of [[[[D(9, "07:30"), "disarm", desk]], off(MORNING, "LATCH", D(9, "07:30"))], [[[D(9, "07:30"), "kill", ROOT]], control(MORNING, (x) => ((x.kill = { ...x.kill, root: { state: 1, unreadable: false } }), (x.arms = [{ account_ref: ACCOUNT, armed: false, record: null, seq: 2, disarm: { reason_code: "OWNER", ts: iso(D(8, "10:00")) } }])))]] as [Ev[], ApiResult<ControlState>][]) {
          expect(good(reads(MORNING, { audit: list(...his, ...evs), control: c, trades: QUIET, standing: autoOff })).verdict).toMatchObject({ kind: "own_stop", headline: wasOff.headline, sentence: expect.stringMatching(/Now, and no part of this night: /) });
        }
        // One he withdrew himself does not overtake it.
        expect(good(reads(MORNING, { audit: list(...his, [D(8, "12:00"), "standing_revoke"], [D(9, "07:30"), "disarm", desk]), control: off(MORNING, "LATCH", D(9, "07:30")), trades: QUIET, standing: autoOff })).verdict.kind).toBe("owner_off");
      });
      it("a row made on the night's own day is the night's, however late it is read; the week's and the standing latches are not placed, so they stay a problem", () => {
        const late = (r: SnapshotRow) => Object.assign(r, { as_of: iso(D(8, "15:00")), age_s: 64_800, stale: true });
        expect(good(reads(MORNING, { snapshots: latched(MORNING, ["DAY"], late), trades: QUIET })).verdict).toMatchObject({ kind: "red", headline: "A safety latch was on when last heard: the loss limit for the day was on" });
        for (const code of ["WEEK", "UNPROTECTED", "STOP_SLIPPAGE", "SOMETHING_NEW"]) expect(good(reads(MORNING, { snapshots: latched(MORNING, [code]), trades: QUIET })).verdict.kind, code).toBe("red");
        // Of the same day, before and after the close, it is that night's too.
        expect(good(reads(AFTER_CLOSE, { snapshots: latched(AFTER_CLOSE, ["DAY"]) })).verdict.kind).toBe("red");
      });
    });

    describe("an engine's own loss limit lasts one New York day, and no row tells of it after", () => {
      const seen = (r: MorningReads) => morningInput(r).engineLimitSeen;
      it("on the night's own day the rows tell; from midnight New York they do not, and the night is not green", () => {
        const a = list([D(9, "08:00"), "arm"]);
        const kinds = [D(9, "16:30"), D(9, "23:59"), D(10, "00:01"), D(10, "09:00")].map((now) => good(reads(now, { audit: a })).verdict.kind);
        expect(kinds).toEqual(["green", "green", "unseen", "unseen"]);
        expect(good(reads(D(9, "16:30"), { audit: a, snapshots: latched(D(9, "16:30"), ["ENGINE"]) })).verdict.kind).toBe("red");
        // Rows made before the close do not speak for the whole session.
        const early = (e: string) => engineRead(D(9, "16:30"), e, (r) => Object.assign(r, { as_of: iso(D(9, "15:59")) }));
        expect(seen(reads(D(9, "16:30"), { audit: a, snapshots: { gap_hunter: early("gap_hunter"), options_clone: early("options_clone") } }))).toBe(false);
        // It is the row's own time that counts, not the time of the draw.
        const justBefore = (e: string) => engineRead(D(10, "00:00"), e, (r) => Object.assign(r, { as_of: iso(D(9, "23:59")) }));
        expect(seen(reads(D(10, "00:00") + 5_000, { audit: a, snapshots: { gap_hunter: justBefore("gap_hunter"), options_clone: justBefore("options_clone") } }))).toBe(true);
        expect(seen(reads(D(10, "00:00") + 5_000, { audit: a, snapshots: { gap_hunter: justBefore("gap_hunter"), options_clone: engineRead(D(10, "00:00"), "options_clone", (r) => Object.assign(r, { as_of: iso(D(10, "00:00")) })) } }))).toBe(false);
      });
      it("a day on which nothing was sold lost nothing: only a whole trade list with none of that day, none open and none without a price says so", () => {
        const a = list([D(9, "08:00"), "arm"]);
        const at9 = (trades: MorningReads["trades"]) => seen(reads(D(10, "09:00"), { audit: a, trades }));
        const none = { trades: [], open: 0, unpriced: 0, skipped: 0 };
        expect(at9(ok<TradesView>(none))).toBe(true);
        for (const bad of [{ ...none, open: 1 }, { ...none, unpriced: 1 }, { ...none, skipped: 1 }]) expect(at9(ok<TradesView>(bad)), JSON.stringify(bad)).toBe(false);
        expect(at9(FAILED)).toBe(false);
        // The api dates a trade by its last fill, and past its limit leaves out the oldest. So one closed after that day may
        // have been sold in part on it, and a cut list that holds only later ones does not reach it.
        const closed = (...times: number[]) => ok(parseTrades({ trades: times.map((t, i) => ({ intent_id: `qd-gap_hunter-20270208-${String(i).padStart(16, "0")}`, engine: "gap_hunter", realised_usd: -1, r: null, closed_at: iso(t) })), open: 0, unpriced: 0 })!);
        expect(at9(closed(D(10, "08:00")))).toBe(false);
        expect(at9(closed(...Array.from({ length: 500 }, (_, i) => D(10, "08:30") - i * 1000)))).toBe(false);
        expect(at9(closed(D(8, "15:00")))).toBe(true);
        // One of the day before that was sold in part on that day and is still held is open.
        expect(at9(ok<TradesView>({ trades: [], open: 1, unpriced: 0, skipped: 0 }))).toBe(false);
        expect(at9(reads().trades)).toBe(false);
      });
    });
  });
  it("random weeks: never told as a night that worked with a stop on inside the session, and no stop of the desk's is told in no report", () => {
    // The api's own rules, small: a kill ends every yes and holds off any arming; a disarm ends the yes and the arming;
    // 09:50 New York arms by itself under a yes, when nothing is armed, or is refused. An arming ends at that day's close, one
    // by hand for an hour ("arm_1h") after that hour.
    type Step = [t: number, action: string, actor: string];
    /** A kill file taken away on the server: the list below holds it as what is true, and the page never sees a row of it. */
    const SERVER = "server";
    const DAYS = ["2027-02-08", "2027-02-09", "2027-02-10"] as const;
    const T = (d: string, time: string) => at(`${d}T${time}:00-05:00`);
    const TIMES = ["02:00", "07:30", "08:10", "08:25", "08:40", "08:55", "09:35", "09:40", "09:45", "10:20", "11:00", "13:00", "15:00", "15:55", "17:30", "18:30", "19:00"];
    const ACTS: [string, string][] = [["arm", "owner"], ["arm", "owner"], ["arm_1h", "owner"], ["disarm", "owner"], ["disarm", "execution"], ["disarm", "execution"], ["disarm", "somebody"], ["kill", "owner"], ["kill", "somebody"], ["kill_clear", "owner"], ["kill_clear", "owner"], ["kill_clear", SERVER], ["kill gap_hunter", "owner"], ["kill gap_hunter", "somebody"], ["kill_clear gap_hunter", "owner"], ["kill_clear gap_hunter", SERVER], ["standing_grant", "owner"], ["standing_grant", "owner"], ["standing_grant", "owner"], ["standing_revoke", "owner"]];
    // mulberry32: whole 32-bit steps, so it does not fall into a short cycle.
    let seed = Number(process.env.SEED ?? 20270208);
    const rnd = (n: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n);
    };
    /** When each arming ends by itself. */
    const endOf = new WeakMap<Audit["rows"][number], number>();

    const played = (steps: Step[], refused: readonly string[]) => {
      const rows: Audit["rows"] = [];
      let yes = false;
      const kills = new Set<string>();
      let armedUntil = 0;
      for (const [t, act, actor] of [...steps, ...DAYS.map((d): Step => [T(d, "09:50"), refused.includes(d) ? "auto_refused" : "auto", "auto.standing"])].sort((a, b) => a[0] - b[0])) {
        const [action, engine = null] = act.split(" ") as [string, string?];
        const kill = kills.size > 0;
        const its = engine ?? "root";
        const armed = t < armedUntil;
        const arms = ["arm", "arm_1h", "auto"].includes(action);
        if (arms && (kill || armed || (action === "auto" && !yes))) continue;
        if ((action === "standing_grant" && kill) || (action === "kill" && kills.has(its))) continue;
        if (action === "kill_clear" && !kills.has(its)) continue;
        const day = nyDay(t);
        if (arms && t >= T(day, "16:00")) continue;
        rows.push(auditRow(rows.length + 1, t, arms ? "arm" : action, { actor, ...(action.startsWith("kill") ? (engine === null ? ROOT : { account_ref: null, scope: "engine", engine }) : {}) }));
        if (arms) endOf.set(rows.at(-1)!, (armedUntil = action === "arm_1h" ? Math.min(t + 3_600_000, T(day, "16:00")) : T(day, "16:00")));
        if (action === "auto_refused") continue;
        if (action === "disarm") armedUntil = 0;
        if (action === "kill") kills.add(its);
        if (action === "kill_clear") kills.delete(its);
        yes = action === "standing_grant" || (yes && arms);
      }
      return rows;
    };
    const nyDay = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(t);
    /** The page at `t`, its reads made from the rows written by then, and with the facts the api does not serve yet filled in as good. */
    const pageAt = (rows: Audit["rows"], t: number) => {
      const seen = rows.filter((x) => Date.parse(x.ts) <= t);
      const last = seen.findLast((x) => x.action === "arm" || x.action === "disarm");
      const isOn = (engine: string | null) => seen.findLast((x) => x.action.startsWith("kill") && x.engine === engine)?.action === "kill";
      const root = isOn(null);
      const merged = (e: string) => ({ state: root || isOn(e) ? 1 : null, unreadable: false, source: root && isOn(e) ? "root+engine" : root ? "root" : isOn(e) ? "engine" : "none" });
      const yes = seen.findLast((x) => !["arm", "auto_refused"].includes(x.action) && x.actor !== SERVER)?.action === "standing_grant";
      const c = control(t, (x) => {
        const ends = last && endOf.get(last);
        const record = last?.action === "arm" ? { ...x.arms[0]!.record!, issued_at: last.ts, expires_at: iso(ends!) } : null;
        x.arms = [{ account_ref: ACCOUNT, armed: record !== null && ends! > t, record, seq: last?.seq ?? 0, disarm: last?.action === "disarm" ? { reason_code: last.actor === "execution" ? "LATCH" : "OWNER", ts: last.ts } : null }];
        x.kill = { root: { state: root ? 1 : null, unreadable: false }, engines: Object.fromEntries(ENGINES.map((e) => [e, merged(e)])) } as ControlState["kill"];
      });
      const standing: MorningReads["standing"] = { ok: true, asOf: iso(t), view: standingView({ kill: KILLS_READ, auto: autoAnswer(yes ? { granted: true, granted_at: iso(t - 1000), figures_match: true, figures_checked_at: iso(t) } : {}, { state: yes ? "on" : "off", reported_at: iso(t - 500) }) }) };
      const input = morningInput(reads(t, { control: c, audit: audit(seen.filter((x) => x.actor !== SERVER).reverse()), standing }));
      const day = input.night.kind === "session" ? input.night.day : null;
      const yesOf = { fact: "yes" as const, day };
      return { input, view: morningView({ ...input, books: { state: "read", day: day!, result: "OK", mismatches: 0, orphans: 0 }, botFinished: yesOf, armTakenUp: yesOf, trades: { read: "yes", count: 0 }, pageKnownLost: "no" }) };
    };
    /** Whether a disarm or a kill was on at some moment of the session, but for the wait of an automatic night for its arming. */
    const stopInside = (rows: Audit["rows"], day: string) => {
      const [open, close] = [T(day, "09:30"), T(day, "16:00")];
      const first = rows.find((x) => x.action === "arm" && Date.parse(x.ts) >= open && Date.parse(x.ts) < close);
      const waited = first?.actor === "auto.standing" && rows.findLast((x) => ["arm", "disarm"].includes(x.action) && Date.parse(x.ts) >= T(day, "00:00") && Date.parse(x.ts) < open)?.action !== "arm";
      const from = waited ? Date.parse(first.ts) : open;
      const onAt = (t: number) => ([["disarm", null], ["kill", null], ["kill", "gap_hunter"]] as const).some(([what, engine]) => rows.findLast((x) => Date.parse(x.ts) <= t && x.engine === engine && (x.action === what || x.action === (what === "kill" ? "kill_clear" : "arm")))?.action === what);
      const made = rows.some((x) => (x.action === "disarm" || x.action === "kill") && Date.parse(x.ts) >= open && Date.parse(x.ts) <= close);
      return made || [from, ...rows.map((x) => Date.parse(x.ts)).filter((t) => t > from && t <= close)].some(onAt);
    };

    /** Whether an arming was in force at some moment of the session. */
    const armedInside = (rows: Audit["rows"], day: string) =>
      rows.some((x) => {
        const off = rows.find((y) => y.seq > x.seq && y.action === "disarm");
        return x.action === "arm" && Date.parse(x.ts) < T(day, "16:00") && Math.min(endOf.get(x)!, off ? Date.parse(off.ts) : Infinity) > T(day, "09:30");
      });

    /** A night that the page tells as one that worked, with no stop in it. */
    const good = (kind: string) => kind === "green" || kind === "unseen";
    let green = 0;
    let unseen = 0;
    let deskStops = 0;
    let mornings = 0;
    let nextDays = 0;
    let servers = 0;
    let unarmed = 0;
    let hidden = 0;
    const different = new Set<string>();
    const nyClock = (t: number) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).format(t);
    for (let i = 0; i < WEEKS; i++) {
      const steps = new Map<number, Step>();
      for (let n = 2 + rnd(6); n > 0; n--) {
        const t = T(DAYS[rnd(2)]!, TIMES[rnd(TIMES.length)]!);
        steps.set(t, [t, ...ACTS[rnd(ACTS.length)]!]);
      }
      const rows = played([[T(DAYS[0], "00:30"), "arm", "owner"], ...steps.values()], DAYS.filter(() => rnd(4) === 0));
      different.add(JSON.stringify([...steps.values()].sort((a, b) => a[0] - b[0])));
      const name = rows.map((x) => `${x.seq} ${x.ts} ${x.action} ${x.engine ?? ""} ${x.actor}`).join("\n");
      // Two sessions, each reported after its close, before the next open, and while the next session runs.
      const looks = DAYS.slice(0, 2).flatMap((d, k) => [T(d, "16:30"), T(d, "23:30"), T(DAYS[k + 1]!, "09:00"), T(DAYS[k + 1]!, "12:00")]).map((t) => ({ t, ...pageAt(rows, t) }));
      for (const { t, input, view } of looks) {
        if (input.night.kind === "session" && !armedInside(rows, input.night.day)) {
          unarmed += 1;
          expect(["green", "unseen", "own_stop"], `told as a night that worked, and nothing was armed on ${input.night.day}, at ${iso(t)}\n${name}`).not.toContain(view.verdict.kind);
        }
        if (!good(view.verdict.kind) || input.night.kind !== "session") continue;
        if (view.verdict.kind === "green") green += 1;
        else unseen += 1;
        expect(stopInside(rows, input.night.day), `green for ${input.night.day} at ${iso(t)}\n${name}`).toBe(false);
      }
      for (const x of rows.filter((y) => y.action === "disarm" && y.actor === "execution")) {
        const made = Date.parse(x.ts);
        const day = nyDay(made);
        deskStops += 1;
        const told = looks.filter((l) => l.input.night.kind === "session" && l.input.night.day === day && l.t > made).map((l) => `${l.view.verdict.headline}. ${l.view.verdict.sentence}`);
        expect(told.some((words) => words.includes("The desk switched trading off by itself")), `the desk's stop of ${x.ts} is told by no report of its own day\n${name}\n${told.join("\n")}`).toBe(true);
      }
      for (const { t, input, view } of looks) {
        // Any stop made and ended on the morning itself is told by that night, and no sentence is told twice.
        const day = input.night.kind === "session" ? input.night.day : "";
        const words = `${view.verdict.headline}. ${view.verdict.sentence}`;
        const lines = view.verdict.sentence.split(/(?<=\.) (?=[A-Z])/).filter((x) => /switched trading off|kill switch/i.test(x));
        expect(new Set(lines).size, `told twice at ${iso(t)}\n${name}\n${words}`).toBe(lines.length);
        for (const x of rows.filter((y) => ["disarm", "kill"].includes(y.action) && nyDay(Date.parse(y.ts)) === day && Date.parse(y.ts) < T(day, "09:30"))) {
          const ended = rows.find((y) => y.seq > x.seq && y.engine === x.engine && y.action === (x.action === "kill" ? "kill_clear" : "arm"));
          if (!ended || Date.parse(ended.ts) > T(day, "09:30")) continue;
          if (ended.actor === SERVER) servers += 1;
          mornings += 1;
          // Under a later kill of the same switch nothing shows that this one was ended on the server: the night is then never green.
          const under = ended.actor === SERVER && rows.some((y) => y.seq > x.seq && y.action === "kill" && y.engine === x.engine && Date.parse(y.ts) <= t);
          if (under) expect(good(view.verdict.kind), name).toBe(false);
          else expect(words, `the stop of ${x.ts} is not told at ${iso(t)}\n${name}`).toContain(`${nyClock(Date.parse(x.ts))} New York)`);
        }
        // And one of the day after is never told as this night's: the night reads as it would without it.
        if (nyDay(t) === day || day === "") continue;
        const after = rows.filter((x) => Date.parse(x.ts) >= T(nyDay(t), "00:00") && Date.parse(x.ts) <= t);
        if (!after.some((x) => x.action === "disarm" || x.action === "kill") || after.some((x) => !["disarm", "kill"].includes(x.action))) continue;
        // A kill of today hides that the one before it was ended on the server: the night then has that one as on, and is not green.
        if (after.some((x) => x.action === "kill") && rows.some((x) => x.actor === SERVER && Date.parse(x.ts) <= t && !after.includes(x))) {
          expect(good(view.verdict.kind), name).toBe(false);
          continue;
        }
        // A disarm of today takes the place of an arming by hand in the control state, and with it the time it ended by itself:
        // whether one from before the open lasted into the session is then not known.
        const newest = rows.findLast((x) => ["arm", "disarm"].includes(x.action) && Date.parse(x.ts) <= t && !after.includes(x));
        if (after.some((x) => x.action === "disarm") && newest?.action === "arm" && newest.actor === "owner" && Date.parse(newest.ts) < T(day, "09:30")) {
          hidden += 1;
          expect(["green", "unseen", "own_stop", "amber"], name).not.toContain(view.verdict.kind);
          continue;
        }
        nextDays += 1;
        const without = pageAt(rows.filter((x) => !after.includes(x)), t).view.verdict;
        // His disarm on top of the desk's takes its cause out of the control state: the cause is then not shown.
        const plain = (v: typeof without) => ({ kind: v.kind, word: v.word, headline: v.headline.replace(/ (because a safety latch tripped|and this page does not show why)/, "") });
        // One that the owner did not make and that still holds has the headline over a fault of the last session, and over
        // nothing else: the word stays, and that fault is told right below it.
        const overIt = without.headline.startsWith("In the last session: ") && !view.verdict.headline.startsWith("In the last session: ");
        if (overIt) {
          expect(after.some((x) => x.actor !== "owner"), name).toBe(true);
          expect(view.verdict.headline, name).toMatch(/still on$|nothing has armed it since$/);
          expect({ kind: view.verdict.kind, word: view.verdict.word }, name).toEqual({ kind: without.kind, word: without.word });
          expect(view.verdict.sentence, name).toMatch(/^In the last session: /);
        } else expect(plain(view.verdict), `another day's stop changed ${day} at ${iso(t)}\n${name}`).toEqual(plain(without));
      }
    }
    // The weeks reach what is asked of them.
    expect(green).toBeGreaterThan(WEEKS / 20);
    expect(unseen).toBeGreaterThan(WEEKS / 20);
    expect(deskStops).toBeGreaterThan(WEEKS / 4);
    expect(mornings).toBeGreaterThan(WEEKS / 40);
    expect(servers).toBeGreaterThan(0);
    expect(unarmed).toBeGreaterThan(WEEKS / 4);
    expect(hidden).toBeGreaterThan(WEEKS / 60);
    expect(different.size).toBeGreaterThan(WEEKS * 0.95);
    expect(nextDays).toBeGreaterThan(WEEKS / 20);
  }, 60_000 + WEEKS * 50);
  it("a stop of the session running now is not the last night's", () => {
    const now = at("2027-02-10T11:00:00-05:00");
    const today = (time: string) => at(`2027-02-10T${time}:00-05:00`);
    const a = audit([auditRow(1, T9("09:00"), "arm"), auditRow(2, today("10:00"), "disarm", { actor: "execution" }), auditRow(3, today("10:20"), "arm")]);
    expect(morningInput(reads(now, { audit: a })).stops.events).toEqual([]);
  });
  it("a root kill is one switch: the api's copies of it on every engine are not read as engine kills", () => {
    const saturday = at("2027-02-13T10:00:00-05:00");
    const root = (source: string) => control(saturday, (c) => { c.kill.root = { state: 2, unreadable: false }; for (const e of ENGINES) c.kill.engines[e] = { state: 2, unreadable: false, source }; });
    const a = audit([auditRow(1, saturday - 60_000, "kill", ROOT)]);
    expect(kindOf(reads(saturday, { control: root("root"), audit: a }))).toBe("owner_off");
    // An engine that also has a kill of its own needs its own row.
    expect(kindOf(reads(saturday, { control: root("root+engine"), audit: a }))).toBe("not_known");
  });
  it("who set a kill is taken from that switch's own row, and not from a kill that was cleared", () => {
    const killed = control(AFTER_CLOSE, (c) => (c.kill.root = { state: 2, unreadable: false }));
    const otherSwitch = audit([auditRow(1, T9("16:10"), "kill", { account_ref: null, scope: "engine", engine: "gap_hunter" })]);
    expect(morningInput(reads(AFTER_CLOSE, { control: killed, audit: otherSwitch })).stops.read).toBe("not_known");
    const cleared = audit([auditRow(1, T9("16:10"), "kill", ROOT), auditRow(2, T9("16:12"), "kill_clear", ROOT)]);
    expect(morningInput(reads(AFTER_CLOSE, { control: killed, audit: cleared })).stops.read).toBe("not_known");
  });
  it("an engine's kill file that cannot be read is not known, as the root's is", () => {
    const c = control(AFTER_CLOSE, (x) => (x.kill.engines.options_clone = { state: null, unreadable: true, source: "engine" }));
    expect(morningInput(reads(AFTER_CLOSE, { control: c })).stops.read).toBe("not_known");
  });
  it("an audit list with a row left out, a broken chain, or that starts after the session's day began, is not read whole", () => {
    const rows = [auditRow(1, T9("09:00"), "arm")];
    const whole = audit(rows);
    if (!whole.ok) throw new Error("the list is good");
    expect(morningInput(reads(AFTER_CLOSE, { audit: whole })).stops.read).toBe("yes");
    expect(morningInput(reads(AFTER_CLOSE, { audit: ok({ ...whole.data, skipped: 1 }) })).stops.read).toBe("not_known");
    expect(morningInput(reads(AFTER_CLOSE, { audit: ok({ ...whole.data, window_ok: false }) })).stops.read).toBe("not_known");
    const late = audit(Array.from({ length: AUDIT_ROWS }, (_, i) => auditRow(100 + i, T9("10:00") + i * 1000, "step_up_used")));
    expect(morningInput(reads(AFTER_CLOSE, { audit: late })).stops.read).toBe("not_known");
  });
  it("an owner disarm row inside the session with no arming before it is not counted either", () => {
    // The control state shows no disarm any more (an arming came after it), so only the audit list tells of this one.
    const noArmBefore = audit([auditRow(1, at("2027-02-09T10:00:00-05:00"), "disarm"), auditRow(2, at("2027-02-09T10:30:00-05:00"), "arm")]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: noArmBefore })).stops).toEqual({ read: "not_known", events: [] });
    const armedFirst = audit([auditRow(1, at("2027-02-09T09:00:00-05:00"), "arm"), auditRow(2, at("2027-02-09T10:00:00-05:00"), "disarm"), auditRow(3, at("2027-02-09T10:30:00-05:00"), "arm")]);
    expect(morningInput(reads(AFTER_CLOSE, { audit: armedFirst })).stops).toEqual({ read: "yes", events: [{ what: "disarm", by: "owner", openingRow: false, standing: false }] });
  });
  it("without the audit list the stops are not known, on a day with no session too: the last session's are asked for", () => {
    expect(morningInput(reads(AFTER_CLOSE, { audit: FAILED })).stops).toEqual({ read: "not_known", events: [] });
    const saturday = at("2027-02-13T10:00:00-05:00");
    expect(morningInput(reads(saturday, { audit: FAILED })).stops).toEqual({ read: "not_known", events: [] });
    expect(kindOf(reads(saturday, { audit: FAILED }))).toBe("not_known");
    expect(kindOf(reads(saturday, { audit: audit([]) }))).toBe("closed");
  });
  it("a control state that is old is not the present state", () => {
    expect(morningInput(reads(AFTER_CLOSE, { control: control(AFTER_CLOSE, (c) => (c.as_of = iso(AFTER_CLOSE - 600_000))) })).stops.read).toBe("not_known");
  });
  it("every latch any snapshot row lists is taken, from a late row too", () => {
    const snapshots = {
      gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", (r) => ((r.state.latches = ["LATCH_SELL_REFUSED", "DAY_LOSS"]), (r.stale = true), (r.age_s = 900))),
      options_clone: engineRead(AFTER_CLOSE, "options_clone", (r) => (r.state.latches = ["LATCH_SELL_REFUSED"])),
    };
    const input = morningInput(reads(AFTER_CLOSE, { snapshots }));
    expect(input.latches).toEqual(["LATCH_SELL_REFUSED", "DAY_LOSS"]);
    // One that a current row lists too is known now; the other only from the old row.
    expect(input.latchesLate).toEqual(["DAY_LOSS"]);
    expect(morningView(input).verdict.kind).toBe("red");
  });
});

describe("everything closed is read from the snapshots, fresh, with execution's own check of its broker view", () => {
  const account = (over: Partial<MorningReads>) => morningInput(reads(AFTER_CLOSE, over)).account;
  const withGap = (change: (r: SnapshotRow) => void, other: (r: SnapshotRow) => void = () => undefined) => ({ snapshots: { gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", change), options_clone: engineRead(AFTER_CLOSE, "options_clone", other) } });
  it("a position an engine lists is open, and one without a stop is counted", () => {
    expect(account(withGap(holding, brokerHolds(1)))).toMatchObject({ positionsOpen: 1, withoutStop: 0 });
    expect(account(withGap((r) => (holding(r), (r.state.positions = [{ ...HELD, protected_at_broker: false, stop_order_ids: [] }])), brokerHolds(1)))).toMatchObject({ positionsOpen: 1, withoutStop: 1 });
    expect(kindOf(reads(AFTER_CLOSE, withGap(holding, brokerHolds(1))))).toBe("red");
  });
  it("a stop flagged with no order id is not confirmed: the count is not known, unless another is known to have none", () => {
    const unconfirmed = { ...HELD, protected_at_broker: true, stop_order_ids: [] };
    expect(account(withGap((r) => (holding(r), (r.state.positions = [unconfirmed])), brokerHolds(1)))).toMatchObject({ positionsOpen: 1, withoutStop: null });
    const bare = { ...HELD, symbol: "BBB", protected_at_broker: false, stop_order_ids: [] };
    expect(account(withGap((r) => (holding(r), (r.state.positions = [unconfirmed, bare])))).withoutStop).toBe(1);
  });
  it("a position the broker holds that no engine lists is open too", () => {
    // The engines list nothing, the broker holds one: it is open, and whether it has a stop is not known.
    const delivered = withGap(brokerHolds(1), brokerHolds(1));
    expect(account(delivered)).toMatchObject({ positionsOpen: 1, withoutStop: null });
    expect(kindOf(reads(AFTER_CLOSE, delivered))).toBe("red");
  });
  it("two rows of one account that disagree on the broker's count: the larger may be open, and it is never flat", () => {
    expect(account(withGap(brokerHolds(1))).positionsOpen).toBe(1);
    expect(account(withGap((r) => (r.account = { grossUsd: 0, brokerPositionCount: null }))).positionsOpen).toBeNull();
  });
  it("a current row made just before the close says nothing of after it; an old one is what was last heard", () => {
    const now = at("2027-02-09T16:00:20-05:00");
    const row = (change: (r: SnapshotRow) => void) => ({ gap_hunter: engineRead(now, "gap_hunter", (r) => (holding(r), change(r))), options_clone: engineRead(now, "options_clone", (r) => (brokerHolds(1)(r), change(r))) });
    const before = morningInput(reads(now, { snapshots: row((r) => Object.assign(r, { as_of: iso(now - 40_000), age_s: 40 })) }));
    expect(before.account.positionsOpen).toBeNull();
    expect(morningView(before).verdict.kind).toBe("not_known");
    const old = morningInput(reads(now, { snapshots: row((r) => Object.assign(r, { as_of: iso(now - 900_000), age_s: 900, stale: true })) }));
    // It was made at 15:45: nobody saw the position after the close.
    expect(morningView(old).verdict.headline).toBe("1 position was open when last heard, before the close");
    const later = at("2027-02-09T17:00:00-05:00");
    const since = { gap_hunter: engineRead(later, "gap_hunter", (r) => (holding(r), Object.assign(r, { as_of: iso(later - 900_000), age_s: 900, stale: true }))), options_clone: engineRead(later, "options_clone", brokerHolds(1)) };
    expect(morningView(morningInput(reads(later, { snapshots: since }))).verdict.headline).toMatch(/still open after the close when last heard/);
  });
  it.each([["UNKNOWN_ORDER", "order"], ["UNKNOWN_POSITION", "position"], ["SHORT_POSITION", "position"], ["POSITION_SHORTFALL", "position"]])("%s at the broker is a problem, on a closed day too, and never everything closed", (code, what) => {
    for (const now of [AFTER_CLOSE, at("2027-02-13T10:00:00-05:00")]) {
      const found = { gap_hunter: engineRead(now, "gap_hunter", (r) => (r.state.health = { status: "degraded", codes: [code] })), options_clone: engineRead(now, "options_clone") };
      const input = morningInput(reads(now, { snapshots: found }));
      expect(input.unaccounted).toEqual([what]);
      expect(morningView(input).verdict.kind).toBe("red");
      expect(morningView(input).rows.find((r) => r.key === "closed")!.chip.word).toBe("No");
    }
  });
  it("a finding execution has not confirmed is not a problem yet, and its check is not ok, so flat is only last seen", () => {
    const now = at("2027-02-13T10:00:00-05:00");
    const maybe = { gap_hunter: engineRead(now, "gap_hunter", (r) => (r.state.health = { status: "degraded", codes: ["UNKNOWN_POSITION_UNCONFIRMED"] })), options_clone: engineRead(now, "options_clone") };
    const h = health(now, (x) => (execution(x).checks = execution(x).checks!.map((c) => (c.name === "reconcile" ? { ...c, status: "degraded", code: "RECONCILE_UNCLEAN" } : c))));
    const v = morningView(morningInput(reads(now, { snapshots: maybe, health: h })));
    expect(v.verdict.kind).toBe("not_known");
    expect(v.rows.find((r) => r.key === "closed")!.chip.word).toBe("Last seen");
  });
  it("a working order is counted", () => {
    const order = { client_order_id: "qd-gap_hunter-20270209-00000000000000aa-p1", broker_order_id: "b-1", kind: "protect" as const, side: "sell" as const, type: "stop" as const, qty: 1, limit_price: null, stop_price: 10, broker_status: "new" };
    expect(account(withGap((r) => (r.state.working_orders = [order]))).workingOrders).toBe(1);
  });
  it("is not known flat when the broker's own count was not sent", () => {
    expect(account(withGap((r) => (r.account = { grossUsd: null, brokerPositionCount: null }))).positionsOpen).toBeNull();
  });
  it.each<[string, MorningReads["snapshots"][string]]>([
    ["a read that failed", FAILED],
    ["an engine that has sent no snapshot", NONE_YET],
    ["an answer with no row", ok({ rows: [], skipped: 0 })],
    ["an answer with a row that could not be read", ok({ rows: [], skipped: 1 })],
  ])("is not known flat with %s", (_name, read) => {
    const a = account({ snapshots: { gap_hunter: read, options_clone: engineRead(AFTER_CLOSE, "options_clone") } });
    expect(a).toMatchObject({ positionsOpen: null, workingOrders: null });
  });
  it("still says a position it did see, beside a read that failed", () => {
    expect(account({ snapshots: { gap_hunter: FAILED, options_clone: engineRead(AFTER_CLOSE, "options_clone", holding) } }).positionsOpen).toBe(1);
  });
  it("a late snapshot is not fresh, and then flat is only last seen", () => {
    const late = withGap((r) => ((r.stale = true), (r.age_s = 400)));
    expect(account(late).fresh).toBe("no");
    expect(morningView(morningInput(reads(AFTER_CLOSE, late))).rows.find((r) => r.key === "closed")!.chip.word).toBe("Last seen");
  });
  it.each<[string, (h: HealthView) => void, string]>([
    ["says its broker view is down", (h) => (execution(h).checks = execution(h).checks!.map((c) => (c.name === "broker_view" ? { ...c, status: "down", code: "BROKER_UNREADABLE" } : c))), "no"],
    ["sends no broker view check", (h) => (execution(h).checks = execution(h).checks!.filter((c) => c.name !== "broker_view")), "not_known"],
    ["was last heard too long ago", (h) => Object.assign(execution(h), { status: "down", code: "STALE", age_s: 900 }), "not_known"],
    ["is not in the health read", (h) => (h.services = h.services.filter((s) => s.service !== "execution")), "not_known"],
  ])("the broker view is not vouched for when execution %s", (_name, change, fact) => {
    expect(account({ health: health(AFTER_CLOSE, change) }).brokerViewOk).toBe(fact);
    expect(account({ health: FAILED }).brokerViewOk).toBe("not_known");
  });
});

describe("trades, pages and the calendar", () => {
  it("counts the trades closed on the session's New York day, and no other day's", () => {
    const two = parseTrades({ trades: ["2027-02-09T10:00:00-05:00", "2027-02-09T15:00:00-05:00", "2027-02-08T15:00:00-05:00"].map((closed_at, i) => ({ intent_id: `qd-gap_hunter-20270209-000000000000000${i}`, engine: "gap_hunter", realised_usd: 0, r: null, closed_at })), open: 0, unpriced: 0 })!;
    expect(morningInput(reads(AFTER_CLOSE, { trades: ok(two) })).trades).toEqual({ read: "yes", count: 2 });
  });
  it("is not a whole count when a closed trade has no price on file or a row could not be read", () => {
    expect(morningInput(reads(AFTER_CLOSE, { trades: ok<TradesView>({ trades: [], open: 0, unpriced: 1, skipped: 0 }) })).trades).toEqual({ read: "not_known", count: 0 });
    expect(morningInput(reads(AFTER_CLOSE, { trades: ok<TradesView>({ trades: [], open: 0, unpriced: 0, skipped: 1 }) })).trades).toEqual({ read: "not_known", count: 0 });
    expect(morningInput(reads(AFTER_CLOSE, { trades: FAILED })).trades).toEqual({ read: "not_known", count: null });
  });
  it("a page execution reports lost is known lost, and red", () => {
    const lost = health(AFTER_CLOSE, (h) => (execution(h).checks = execution(h).checks!.map((c) => (c.name === "pager" ? { ...c, status: "degraded", code: "PAGE_LOST" } : c))));
    expect(morningInput(reads(AFTER_CLOSE, { health: lost })).pageKnownLost).toBe("yes");
    expect(kindOf(reads(AFTER_CLOSE, { health: lost }))).toBe("red");
    const paused = { gap_hunter: engineRead(AFTER_CLOSE, "gap_hunter", (r) => (r.state.entries_off_codes = ["PAGE_LOST"])), options_clone: engineRead(AFTER_CLOSE, "options_clone") };
    expect(morningInput(reads(AFTER_CLOSE, { snapshots: paused })).pageKnownLost).toBe("yes");
    expect(morningInput(reads(AFTER_CLOSE, { health: FAILED })).pageKnownLost).toBe("not_known");
  });
  it("an alert any service says is lost is known lost, the api's own record of them too, on any day", () => {
    const saturday = at("2027-02-13T10:00:00-05:00");
    const inApi = health(saturday, (h) => (h.api.checks = h.api.checks.map((c) => (c.name === "page_record" ? { ...c, status: "down", code: "PAGE_LOST" } : c))));
    const inData = health(saturday, (h) => (h.services.find((s) => s.service === "market-data")!.checks![0] = { name: "entitlement", status: "down", code: "PAGE_LOST" }));
    for (const h of [inApi, inData]) expect(kindOf(reads(saturday, { health: h }))).toBe("red");
    // With that record not in the answer, it is not known: never "none known lost".
    const without = health(saturday, (h) => (h.api.checks = h.api.checks.filter((c) => c.name !== "page_record")));
    expect(morningInput(reads(saturday, { health: without })).pageKnownLost).toBe("not_known");
  });
  it("a calendar that could not be read is not known, never a guess", () => {
    const input = morningInput(reads(AFTER_CLOSE, { calendarAhead: FAILED }));
    expect(input.night).toEqual({ kind: "not_known" });
    expect(morningView(input).verdict.kind).toBe("not_known");
  });
  it("needs the days behind today only before the open and while a session runs", () => {
    expect(morningInput(reads(AFTER_CLOSE, { calendarBack: FAILED })).night).toEqual({ kind: "session", day: "2027-02-09", runningNow: false });
    const early = at("2027-02-10T08:00:00-05:00");
    expect(morningInput(reads(early, { calendarBack: FAILED })).night).toEqual({ kind: "not_known" });
  });
  it("a weekend with everything read is closed, with the last session named; with a position open it is red", () => {
    const saturday = at("2027-02-13T10:00:00-05:00");
    const v = morningView(morningInput(reads(saturday)));
    expect(v.verdict.kind).toBe("closed");
    expect(v.verdict.sentence).toContain("Fri, Feb 12");
    const open = { gap_hunter: engineRead(saturday, "gap_hunter", holding), options_clone: engineRead(saturday, "options_clone", brokerHolds(1)) };
    expect(kindOf(reads(saturday, { snapshots: open }))).toBe("red");
  });
});
