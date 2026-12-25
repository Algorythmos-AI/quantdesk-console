import { describe, expect, it } from "vitest";
import { agedBy, CLOCK_SLACK_S, freshnessOf, heartbeatView, markAge, markAgeAt, MARK_OLD_AFTER_S, SNAPSHOT_LATE_AFTER_S } from "@/lib/freshness";
import { hero } from "@/lib/now-state";
import { ageSafetyView, CONTROL_CLOCK_SLACK_S, CONTROL_LATE_AFTER_S, controlFreshness, safetyView, type Read, type SafetyInput } from "@/lib/safety";
import type { ControlState, SnapshotRow } from "@/lib/types";
import { buildFixtures } from "../fixtures/data";
import { serverErrorLines } from "../e2e/server-errors";

const NOW = new Date("2026-12-01T15:00:00Z");
const fx = buildFixtures(NOW.getTime());
const control = (over: (c: ControlState) => void = () => undefined): Read<ControlState> => {
  const c = structuredClone(fx.control) as unknown as ControlState;
  over(c);
  return { ok: true, data: c };
};
const snap = (engine: string, over: (r: SnapshotRow) => void = () => undefined): Read<{ rows: SnapshotRow[] }> => {
  const r = structuredClone((fx.snapshots[engine] as { snapshots: SnapshotRow[] }).snapshots[0]!);
  r.account = { grossUsd: 10.5, brokerPositionCount: 1 }; // as the reads layer parses it
  over(r);
  return { ok: true, data: { rows: [r] } };
};
const input = (over: Partial<SafetyInput> = {}): SafetyInput => ({
  control: control(),
  snapshots: { gap_hunter: snap("gap_hunter"), options_clone: snap("options_clone") },
  engines: ["gap_hunter", "options_clone"],
  now: NOW,
  ...over,
});
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();
const tile = (v: ReturnType<typeof safetyView>, key: string) => v.tiles.find((t) => t.key === key)!;
const source = (v: ReturnType<typeof safetyView>, key: string) => v.sources.find((s) => s.key === key)!;

describe("an age a while after it was read", () => {
  it("passes from fresh to late to stopped as the seconds since the draw add up", () => {
    const f = freshnessOf({ ageS: 72, stale: false });
    expect(f.state).toBe("fresh");
    expect(agedBy(f, 0)).toEqual({ state: "fresh", ageS: 72 });
    expect(agedBy(f, 3)).toEqual({ state: "fresh", ageS: 75 });
    expect(agedBy(f, 4)).toEqual({ state: "late", ageS: 76 });
    expect(agedBy(f, 78)).toEqual({ state: "late", ageS: 150 });
    expect(agedBy(f, 79)).toEqual({ state: "stopped", ageS: 151 });
  });
  it("never reads a healthy 60 s feed as late: every age from a snapshot that just arrived to one just before the next", () => {
    for (let age = 0; age <= 62; age++) expect(freshnessOf({ ageS: age, stale: false }).state).toBe("fresh");
  });
  it("keeps three late limits before stopped for a source with its own limit", () => {
    expect(freshnessOf({ ageS: 90, lateAfterS: 30 }).state).toBe("late");
    expect(freshnessOf({ ageS: 91, lateAfterS: 30 }).state).toBe("stopped");
  });
  it("never turns a late reading fresh again, and never makes an age younger", () => {
    const flagged = freshnessOf({ ageS: 5, stale: true });
    expect(agedBy(flagged, 1).state).toBe("late");
    expect(agedBy(freshnessOf({ ageS: 10 }), -50)).toEqual({ state: "fresh", ageS: 10 });
    expect(agedBy(freshnessOf({ ageS: 10 }), Number.NaN)).toEqual({ state: "fresh", ageS: 10 });
  });
  it("leaves an unknown age unknown", () => {
    expect(agedBy(freshnessOf({ ageS: null }), 100)).toEqual({ state: "unknown", ageS: null });
  });
  it("judges against the source's own limit", () => {
    expect(agedBy({ state: "fresh", ageS: 0 }, 31, CONTROL_LATE_AFTER_S).state).toBe("late");
    expect(agedBy({ state: "fresh", ageS: 0 }, 31, 60).state).toBe("fresh");
  });
});

describe("heartbeat", () => {
  it("is good only within its limit and on a snapshot that is not late", () => {
    expect(heartbeatView(4, 30, false)).toEqual({ ok: true, note: null });
    expect(heartbeatView(30, 30, false).ok).toBe(true);
    expect(heartbeatView(31, 30, false)).toEqual({ ok: false, note: "over 30 s" });
    expect(heartbeatView(4, 30, true)).toEqual({ ok: false, note: "snapshot late" });
    expect(heartbeatView(4, 30, true, true)).toEqual({ ok: false, note: "snapshot age not known" });
    expect(heartbeatView(-4, 30, false)).toEqual({ ok: false, note: "age not known" });
    expect(heartbeatView(0, 30, false).ok).toBe(true);
  });
});

describe("figures that rest on a mark", () => {
  it("are current only on a mark within the limit from a snapshot that is not late", () => {
    // Its own limit, past one snapshot cycle: a quote 2 s old when sent is still current when the next snapshot is due.
    expect(MARK_OLD_AFTER_S).toBe(90);
    expect(MARK_OLD_AFTER_S).toBeGreaterThan(SNAPSHOT_LATE_AFTER_S);
    for (let since = 0; since <= 62; since++) expect(markAge({ markAgeS: 2 + since, snapshotLate: false })).toBe("current");
    expect(markAge({ markAgeS: 4, snapshotLate: false })).toBe("current");
    expect(markAge({ markAgeS: MARK_OLD_AFTER_S, snapshotLate: false })).toBe("current");
    expect(markAge({ markAgeS: MARK_OLD_AFTER_S + 1, snapshotLate: false })).toBe("old");
    expect(markAge({ markAgeS: 4, snapshotLate: true })).toBe("old");
  });
  it("are never current on a mark with no time", () => {
    expect(markAge({ markAgeS: null, snapshotLate: false })).toBe("undated");
    expect(markAge({ markAgeS: Number.NaN, snapshotLate: false })).toBe("undated");
    expect(markAge({ markAgeS: -3, snapshotLate: false })).toBe("undated");
  });
});

describe("the now-state sentence", () => {
  it("carries no age of its own when the snapshot is late: the badge beside it counts", () => {
    const row = structuredClone((fx.snapshots.options_clone as { snapshots: SnapshotRow[] }).snapshots[0]!);
    const h = hero({ snapshot: { ...row, stale: true, age_s: 100 }, kill: { state: null, unreadable: false } });
    expect(h.word).toBe("Snapshot late");
    expect(h.line).toContain("The snapshot is late");
    expect(h.line).not.toMatch(/\d+ (s|min) ago/);
  });
});

describe("the control state's own age", () => {
  it("is read from the document's as_of", () => {
    expect(controlFreshness(ago(0), NOW)).toEqual({ state: "fresh", ageS: 0 });
    expect(controlFreshness(ago(12), NOW)).toEqual({ state: "fresh", ageS: 12 });
    expect(controlFreshness(ago(CONTROL_LATE_AFTER_S + 1), NOW).state).toBe("late");
    expect(controlFreshness(ago(600), NOW).state).toBe("stopped");
  });
  it("takes a time a little ahead of the console's clock as now, and one further ahead as unknown", () => {
    expect(controlFreshness(ago(-CONTROL_CLOCK_SLACK_S), NOW)).toEqual({ state: "fresh", ageS: 0 });
    expect(controlFreshness(ago(-CONTROL_CLOCK_SLACK_S - 1), NOW)).toEqual({ state: "unknown", ageS: null });
  });
  it("is unknown when as_of is not a time", () => {
    expect(controlFreshness("yesterday", NOW)).toEqual({ state: "unknown", ageS: null });
    expect(controlFreshness("", NOW)).toEqual({ state: "unknown", ageS: null });
  });
  it("a current control document reads as before", () => {
    const v = safetyView(input());
    expect(source(v, "control")).toMatchObject({ state: "read", stale: false, fresh: { state: "fresh", ageS: 0 } });
    expect(v.overall).toBe("clear");
  });
  it("a control document older than the limit is late: never all clear, and an off switch says so", () => {
    const v = safetyView(input({ control: control((c) => (c.as_of = ago(120))) }));
    expect(source(v, "control")).toMatchObject({ stale: true, fresh: { state: "stopped", ageS: 120 } });
    expect(v.overall).toBe("stale");
    expect(tile(v, "kill-root")).toMatchObject({ on: false, word: "Off, but late", tone: "warn", stale: true });
    expect(tile(v, "kill-root").detail).toMatch(/control state is late/);
    expect(tile(v, "kill-options_clone").word).toBe("Off, but late");
    expect(tile(v, "arm-live-main")).toMatchObject({ word: "Armed, but late", tone: "warn", stale: true });
    // The latch comes from the snapshot, which is fresh.
    expect(tile(v, "latch-options_clone")).toMatchObject({ word: "Clear", stale: false });
  });
  it("a kill that is on stays on with a late control document", () => {
    const v = safetyView(
      input({
        control: control((c) => ((c.as_of = ago(120)), (c.kill.root = { state: 2, unreadable: false }))),
        snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.kill_state = 2)), options_clone: snap("options_clone", (r) => (r.state.kill_state = 2)) },
      }),
    );
    expect(tile(v, "kill-root")).toMatchObject({ on: true, word: "On, state 2", tone: "bad", stale: true });
    expect(v.overall).toBe("on");
  });
  it("a control document with no usable time is unknown, never current", () => {
    const v = safetyView(input({ control: control((c) => (c.as_of = "not a time")) }));
    expect(source(v, "control").fresh).toEqual({ state: "unknown", ageS: null });
    expect(v.overall).toBe("unknown");
    expect(tile(v, "kill-root")).toMatchObject({ on: null, word: "Off, age unknown", tone: "warn" });
    expect(tile(v, "arm-live-main").word).toBe("Armed, age unknown");
  });
});

describe("the safety view a while after it was drawn", () => {
  it("is unchanged at the moment of the draw", () => {
    const v = safetyView(input());
    expect(ageSafetyView(v, 0)).toBe(v);
  });
  it("counts every source's age on", () => {
    const v = ageSafetyView(safetyView(input()), 5);
    expect(source(v, "control").fresh).toEqual({ state: "fresh", ageS: 5 });
    expect(source(v, "snap-options_clone").fresh).toEqual({ state: "fresh", ageS: 8 });
    expect(v.overall).toBe("clear");
  });
  it("stops saying all clear when a snapshot passes its limit, and its latch says late", () => {
    const drawn = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: snap("options_clone", (r) => (r.age_s = 72)) } }));
    expect(drawn.overall).toBe("clear");
    expect(ageSafetyView(drawn, 3).overall).toBe("clear");
    const v = ageSafetyView(drawn, 4);
    expect(v.overall).toBe("stale");
    expect(source(v, "snap-options_clone")).toMatchObject({ stale: true, fresh: { state: "late", ageS: 76 } });
    expect(tile(v, "latch-options_clone")).toMatchObject({ on: false, word: "Clear, but late", tone: "warn", stale: true });
    expect(tile(v, "latch-gap_hunter").word).toBe("Clear");
    expect(tile(v, "kill-root").word).toBe("Off");
  });
  it("turns what control says late when the control document passes its limit", () => {
    const v = ageSafetyView(safetyView(input()), CONTROL_LATE_AFTER_S + 1);
    expect(source(v, "control").stale).toBe(true);
    expect(tile(v, "kill-root").word).toBe("Off, but late");
    expect(tile(v, "arm-live-main").word).toBe("Armed, but late");
    expect(v.overall).toBe("stale");
  });
  it("keeps a switch that is on as on, and an unknown as unknown", () => {
    const latched = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.latches = ["DAY_LOSS"])), options_clone: snap("options_clone") } }));
    const v = ageSafetyView(latched, 500);
    expect(tile(v, "latch-gap_hunter")).toMatchObject({ on: true, word: "Latched", tone: "bad" });
    expect(v.overall).toBe("on");
    const unknown = ageSafetyView(safetyView(input({ control: { ok: false } })), 500);
    expect(unknown.overall).toBe("unknown");
    expect(tile(unknown, "kill-root").word).toBe("Unknown");
  });
});

describe("a stale snapshot is not a witness against a kill that is on", () => {
  const killOn = () => control((c) => void (c.kill.engines.options_clone = { ...c.kill.engines.options_clone!, state: 1 }));
  const snapOff = (ageS: number, stale = false) =>
    snap("options_clone", (r) => {
      r.age_s = ageS;
      r.stale = stale;
      r.state.kill_state = 0;
    });
  const view = (ageS: number, stale = false) => safetyView(input({ control: killOn(), snapshots: { gap_hunter: snap("gap_hunter"), options_clone: snapOff(ageS, stale) } }));

  it("a fresh snapshot that says off leaves the kill on, flagged as not yet confirmed by execution", () => {
    const v = view(3);
    expect(tile(v, "kill-options_clone")).toMatchObject({ on: true, word: "On, state 1", tone: "bad", conflict: true });
    expect(tile(v, "kill-options_clone").detail).toContain("Not yet confirmed by execution");
    expect(v.overall).toBe("on");
    expect(v.onCount).toBe(1);
  });
  it("a late snapshot that says off does not: the kill reads on, and the panel says a switch is on", () => {
    for (const v of [view(SNAPSHOT_LATE_AFTER_S + 5), view(3, true), view(SNAPSHOT_LATE_AFTER_S * 3 + 1)]) {
      expect(tile(v, "kill-options_clone")).toMatchObject({ on: true, word: "On, state 1", conflict: false });
      expect(v.overall).toBe("on");
      expect(v.onCount).toBe(1);
    }
  });
  it("a snapshot that goes late in the browser stops flagging the kill as unconfirmed there", () => {
    const drawn = view(SNAPSHOT_LATE_AFTER_S - 3);
    expect(drawn.overall).toBe("on");
    expect(tile(ageSafetyView(drawn, 2), "kill-options_clone").conflict).toBe(true);
    const later = ageSafetyView(drawn, 5);
    expect(tile(later, "kill-options_clone")).toMatchObject({ on: true, word: "On, state 1", conflict: false });
    expect(later.overall).toBe("on");
    // And once the control state is late too, the kill still reads on.
    const muchLater = ageSafetyView(drawn, CONTROL_LATE_AFTER_S + 5);
    expect(tile(muchLater, "kill-options_clone")).toMatchObject({ on: true, stale: true });
    expect(muchLater.overall).toBe("on");
  });
  it("a late snapshot that says 2, against a control state that says off, is still a dispute: off is not vouched for", () => {
    const v = safetyView(
      input({
        snapshots: {
          gap_hunter: snap("gap_hunter"),
          options_clone: snap("options_clone", (r) => {
            r.age_s = SNAPSHOT_LATE_AFTER_S + 5;
            r.state.kill_state = 2;
          }),
        },
      }),
    );
    expect(tile(v, "kill-options_clone")).toMatchObject({ on: null, word: "In dispute" });
    expect(v.overall).not.toBe("clear");
  });
});

describe("the age of a mark from its own time", () => {
  const now = NOW.getTime();
  it("is the seconds since it", () => {
    expect(markAgeAt(ago(4), now)).toBe(4);
    expect(markAgeAt(ago(300), now)).toBe(300);
  });
  it("is zero for a time within the clocks' slack of now", () => {
    expect(markAgeAt(ago(-CLOCK_SLACK_S), now)).toBe(0);
  });
  it("is not known for a time in the future, a missing time or one that cannot be read: never a mark of this moment", () => {
    expect(markAgeAt(ago(-(CLOCK_SLACK_S + 1)), now)).toBeNull();
    expect(markAgeAt(ago(-3600), now)).toBeNull();
    expect(markAgeAt(null, now)).toBeNull();
    expect(markAgeAt(undefined, now)).toBeNull();
    expect(markAgeAt("soon", now)).toBeNull();
    expect(markAge({ markAgeS: markAgeAt(ago(-3600), now), snapshotLate: false })).toBe("undated");
  });
});

describe("the browser tests' server-error gate", () => {
  const ours = (route: string, error: string) => JSON.stringify({ level: "error", event: "request_error", path: route, route, error });
  it("fails on every server error: none is let through by name", () => {
    expect(serverErrorLines(ours("/live", "TypeError: Cannot read properties of null (reading 'engine')"))).toHaveLength(1);
    expect(serverErrorLines("⨯ Error: boom")).toEqual(["⨯ Error: boom"]);
    expect(serverErrorLines("Unhandled rejection")).toHaveLength(1);
    expect(serverErrorLines(["ready", JSON.stringify({ level: "warn", event: "read_failed" })].join("\n"))).toEqual([]);
  });
});
