import { describe, expect, it } from "vitest";
import { ageSafetyView, bareWords, safetyView, tilesOf, type Read, type SafetyInput } from "@/lib/safety";
import type { ControlState, SnapshotRow } from "@/lib/types";
import { buildFixtures } from "../fixtures/data";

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
const tile = (v: ReturnType<typeof safetyView>, key: string) => v.tiles.find((t) => t.key === key)!;

describe("safety tiles", () => {
  it("is all clear only when every switch is off from fresh sources", () => {
    const v = safetyView(input());
    expect(v.overall).toBe("clear");
    expect(tile(v, "kill-root").word).toBe("Off");
    expect(tile(v, "latch-gap_hunter").word).toBe("Clear");
  });
  it("is never all clear while a source is stale", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => ((r.stale = true), (r.age_s = 120))), options_clone: snap("options_clone") } }));
    expect(v.overall).toBe("stale");
    expect(tile(v, "latch-gap_hunter").word).toBe("Clear, but late");
  });
  it("is never all clear while a source is unknown (a failed read, a 404)", () => {
    expect(safetyView(input({ control: { ok: false } })).overall).toBe("unknown");
    expect(safetyView(input({ snapshots: { gap_hunter: { ok: false }, options_clone: snap("options_clone") } })).overall).toBe("unknown");
    const none: Read<{ rows: SnapshotRow[] }> = { ok: true, data: { rows: [] } };
    expect(safetyView(input({ snapshots: { gap_hunter: none, options_clone: snap("options_clone") } })).overall).toBe("unknown");
  });
  it("shows an unreadable kill file as on, and a kill as on with its state in words", () => {
    const v = safetyView(input({ control: control((c) => (c.kill.root = { state: 1, unreadable: true })) }));
    expect(v.overall).toBe("on");
    expect(tile(v, "kill-root").word).toBe("On, state 1");
    expect(tile(v, "kill-root").detail).toMatch(/could not be read/);
  });
  it("a latch is on and says its codes", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.latches = ["DAY_LOSS"])), options_clone: snap("options_clone") } }));
    expect(tile(v, "latch-gap_hunter")).toMatchObject({ on: true, word: "Latched" });
    expect(tile(v, "latch-gap_hunter").detail).toContain("DAY_LOSS");
    expect(v.overall).toBe("on");
  });
  it("is in dispute, not clear, when the snapshot reports a kill above execution's own hold and control shows none", () => {
    for (const k of [2, 3] as const) {
      const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.kill_state = k)), options_clone: snap("options_clone") } }));
      expect(tile(v, "kill-gap_hunter")).toMatchObject({ on: null, word: "In dispute", conflict: true });
      expect(tile(v, "kill-gap_hunter").detail).toContain(`kill state ${k}`);
      expect(v.overall).toBe("unknown");
    }
    const armed = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.armed = false)), options_clone: snap("options_clone") } }));
    expect(tile(armed, "arm-live-main").word).toBe("In dispute");
    // The api armed and execution did not: the tile says what that means and where the reason is.
    expect(tile(armed, "arm-live-main").detail).toContain("execution reports it is not armed");
    expect(tile(armed, "arm-live-main").detail).toContain("ARM_REFUSED");
    // It disarmed since: its own codes are named, and the log is not pointed at.
    const since = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => ((r.state.armed = false), (r.state.disarmed_codes = ["DAY_LOSS"]))), options_clone: snap("options_clone", (r) => ((r.state.armed = false), (r.state.disarmed_codes = ["DAY_LOSS"]))) } }));
    expect(tile(since, "arm-live-main").word).toBe("In dispute");
    expect(tile(since, "arm-live-main").detail).toContain("it disarmed since: DAY_LOSS");
    expect(tile(since, "arm-live-main").detail).not.toContain("ARM_REFUSED");
  });
  describe("an engine the arming gives no budget", () => {
    const onlyClone = (c: ControlState) => (c.arms[0]!.record!.budgets = [{ engine: "options_clone", usd: 70 }]);
    const gapOff = (over: (r: SnapshotRow) => void = () => undefined) => snap("gap_hunter", (r) => ((r.state.armed = false), (r.state.budget_usd = 0), over(r)));
    const arm = (snapshots: SafetyInput["snapshots"], c: (c: ControlState) => void = onlyClone) => tile(safetyView(input({ control: control(c), snapshots })), "arm-live-main");

    it("is not a dispute beside a funded engine that reports armed, and the tile says which engine has no budget", () => {
      const v = safetyView(input({ control: control(onlyClone), snapshots: { gap_hunter: gapOff(), options_clone: snap("options_clone") } }));
      const t = tile(v, "arm-live-main");
      expect(t).toMatchObject({ on: true, word: "Armed", conflict: false });
      expect(t.detail).toContain("Until ");
      expect(t.detail).toContain("No budget for Gap Hunter in this arming");
      expect(v.overall).toBe("clear");
    });
    it("stays a dispute when the record does fund that engine", () => {
      expect(arm({ gap_hunter: gapOff(), options_clone: snap("options_clone") }, () => undefined).word).toBe("In dispute");
    });
    it("stays a dispute when its row still shows a budget", () => {
      expect(arm({ gap_hunter: snap("gap_hunter", (r) => (r.state.armed = false)), options_clone: snap("options_clone") }).word).toBe("In dispute");
    });
    it("stays a dispute, with the codes, when its row carries a disarm code", () => {
      const t = arm({ gap_hunter: gapOff((r) => (r.state.disarmed_codes = ["DAY_LOSS"])), options_clone: snap("options_clone") });
      expect(t.word).toBe("In dispute");
      expect(t.detail).toContain("it disarmed since: DAY_LOSS");
    });
    it("stays a dispute when the funded engine does not report armed, and that engine is the one in question", () => {
      const t = arm({ gap_hunter: gapOff(), options_clone: snap("options_clone", (r) => (r.state.armed = false)) });
      expect(t.word).toBe("In dispute");
      expect(t.detail).toContain("ARM_REFUSED");
    });
    it("stays a dispute when no funded engine has a row at all: nothing shows execution took the arming up", () => {
      const none: Read<{ rows: SnapshotRow[] }> = { ok: true, data: { rows: [] } };
      expect(arm({ gap_hunter: gapOff(), options_clone: none }).word).toBe("In dispute");
    });
    it("is still a dispute the other way: control not armed, a row armed", () => {
      const t = tile(safetyView(input({ control: control(onlyClone), now: new Date("2026-12-02T15:00:00Z"), snapshots: { gap_hunter: gapOff(), options_clone: snap("options_clone") } })), "arm-live-main");
      expect(t.word).toBe("In dispute");
    });
  });
  it("says the arming window and an expired arming", () => {
    expect(tile(safetyView(input()), "arm-live-main").word).toBe("Armed");
    const expired = safetyView(input({ now: new Date("2026-12-02T15:00:00Z") }));
    expect(tile(expired, "arm-live-main").word).toBe("In dispute");
    expect(tile(expired, "arm-live-main").detail).toBe("The control state shows no arming in force, but execution's snapshot says it is armed.");
    const off = safetyView(
      input({
        control: control((c) => {
          c.arms[0]!.armed = false;
          c.arms[0]!.record = null;
        }),
        snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.armed = false)), options_clone: snap("options_clone", (r) => (r.state.armed = false)) },
      }),
    );
    expect(tile(off, "arm-live-main").word).toBe("Not armed");
    // After a disarm the tile says who disarmed and why (execution on a latch here), still "Not armed".
    const latched = safetyView(
      input({
        control: control((c) => {
          c.arms[0]!.armed = false;
          c.arms[0]!.record = null;
          c.arms[0]!.disarm = { reason_code: "LATCH", ts: "2026-12-01T14:55:00Z" };
        }),
        snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.armed = false)), options_clone: snap("options_clone", (r) => (r.state.armed = false)) },
      }),
    );
    expect(tile(latched, "arm-live-main").word).toBe("Not armed");
    expect(tile(latched, "arm-live-main").detail).toMatch(/^Disarmed .*a latch tripped \(the latch tile says which\)\. Trading is off until the owner arms it\.$/);
  });
  it("says checking, never clear, when a position finding is seen on one poll only", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: snap("options_clone", (r) => (r.state.health = { status: "degraded", codes: ["POSITION_SHORTFALL_UNCONFIRMED"] })) } }));
    expect(v.overall).not.toBe("clear");
    expect(tile(v, "latch-options_clone")).toMatchObject({ word: "Execution checking", tone: "warn", degraded: true });
    expect(tile(v, "latch-options_clone").detail).toContain("checks it again on its next poll");
    // One confirmed code among them: degraded, not checking.
    const mixed = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: snap("options_clone", (r) => (r.state.health = { status: "degraded", codes: ["POSITION_SHORTFALL_UNCONFIRMED", "UNKNOWN_ORDER"] })) } }));
    expect(tile(mixed, "latch-options_clone").word).toBe("Execution degraded");
  });
  it("is never all clear while execution reports its health not ok (a reconcile mismatch: a stray position)", () => {
    // Execution disarms on UNKNOWN_POSITION and reports it only in health; no kill, no latch, no pause.
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: snap("options_clone", (r) => (r.state.health = { status: "degraded", codes: ["UNKNOWN_POSITION"] })) } }));
    expect(v.overall).toBe("degraded");
    expect(tile(v, "latch-options_clone")).toMatchObject({ word: "Execution degraded", tone: "warn", degraded: true });
    expect(tile(v, "latch-options_clone").detail).toContain("UNKNOWN_POSITION");
    // Codes with an "ok" status, and "down", count too.
    const codesOnly = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.health = { status: "ok", codes: ["UNKNOWN_ORDER"] })), options_clone: snap("options_clone") } }));
    expect(codesOnly.overall).toBe("degraded");
    const down = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.health = { status: "down", codes: [] })), options_clone: snap("options_clone") } }));
    expect(tile(down, "latch-gap_hunter").word).toBe("Execution down");
    // A latch that is on stays on, with the health added; "on" outranks "degraded".
    const both = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => ((r.state.latches = ["DAY_LOSS"]), (r.state.health = { status: "degraded", codes: ["UNKNOWN_POSITION"] }))), options_clone: snap("options_clone") } }));
    expect(both.overall).toBe("on");
    expect(tile(both, "latch-gap_hunter")).toMatchObject({ word: "Latched", on: true });
    expect(tile(both, "latch-gap_hunter").detail).toContain("UNKNOWN_POSITION");
    // A late snapshot that is degraded is never clear either.
    const late = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => ((r.stale = true), (r.age_s = 120), (r.state.health = { status: "degraded", codes: ["UNKNOWN_POSITION"] }))), options_clone: snap("options_clone") } }));
    expect(late.overall).not.toBe("clear");
  });
  it("every tile carries a word, not colour alone", () => {
    for (const t of safetyView(input()).tiles) expect(t.word.length).toBeGreaterThan(0);
  });
});

describe("safety tiles over every account row of a snapshot", () => {
  const row = (engine: string, over: (r: SnapshotRow) => void = () => undefined): SnapshotRow => {
    const r = structuredClone((fx.snapshots[engine] as { snapshots: SnapshotRow[] }).snapshots[0]!);
  r.account = { grossUsd: 10.5, brokerPositionCount: 1 }; // as the reads layer parses it
    over(r);
    return r;
  };
  const second = (r: SnapshotRow) => (r.account_ref = "live-second");
  /** gap_hunter with the main account's row and a second account's row, and `skipped` rows that could not be read. */
  const two = (over: (r: SnapshotRow) => void = () => undefined, skipped = 0): Read<{ rows: SnapshotRow[]; skipped: number }> => ({
    ok: true,
    data: { rows: [row("gap_hunter"), row("gap_hunter", (r) => (second(r), over(r)))], skipped },
  });
  const withTwo = (g: Read<{ rows: SnapshotRow[]; skipped?: number }>, more: Partial<SafetyInput> = {}) => safetyView(input({ snapshots: { gap_hunter: g, options_clone: snap("options_clone") }, ...more }));

  it("keeps the bare keys when an engine has one account row", () => {
    const v = safetyView(input());
    expect(tilesOf(v, "kill", "gap_hunter").map((t) => t.key)).toEqual(["kill-gap_hunter"]);
    expect(tilesOf(v, "latch", "gap_hunter").map((t) => t.key)).toEqual(["latch-gap_hunter"]);
  });
  it("gives each account its own kill and latch tile, named by its account, and is clear when every one is", () => {
    const v = withTwo(two());
    expect(tilesOf(v, "kill", "gap_hunter").map((t) => t.key)).toEqual(["kill-gap_hunter@live-main", "kill-gap_hunter@live-second"]);
    expect(tile(v, "latch-gap_hunter@live-second").label).toBe("Gap Hunter, live-second latch");
    expect(v.sources.map((x) => x.key)).toEqual(expect.arrayContaining(["snap-gap_hunter@live-main", "snap-gap_hunter@live-second"]));
    expect(v.overall).toBe("clear");
  });
  it("a latch on the second account is on: the verdict is never all clear", () => {
    const v = withTwo(two((r) => (r.state.latches = ["DAY_LOSS"])));
    expect(tile(v, "latch-gap_hunter@live-main").word).toBe("Clear");
    expect(tile(v, "latch-gap_hunter@live-second")).toMatchObject({ on: true, word: "Latched" });
    expect(v.overall).toBe("on");
  });
  it("a kill state of 2 on the second account with no kill file is in dispute, not clear", () => {
    const v = withTwo(two((r) => (r.state.kill_state = 2)));
    expect(tile(v, "kill-gap_hunter@live-main").word).toBe("Off");
    expect(tile(v, "kill-gap_hunter@live-second")).toMatchObject({ on: null, word: "In dispute", conflict: true });
    expect(v.overall).toBe("unknown");
  });
  it("a kill file on the engine is on for every account's tile", () => {
    const v = withTwo(two(), { control: control((c) => (c.kill.engines.gap_hunter = { state: 1, unreadable: false, source: null })) });
    for (const t of tilesOf(v, "kill", "gap_hunter")) expect(t).toMatchObject({ on: true, word: "On, state 1" });
    expect(v.overall).toBe("on");
  });
  it("compares the second account's row with its own arming record", () => {
    const v = withTwo(two(), {
      control: control((c) => {
        c.arms.push({ account_ref: "live-second", armed: false, record: null, seq: 2 } as (typeof c.arms)[number]);
      }),
    });
    // The second account's row says armed; its own record says not: in dispute, never "Not armed".
    expect(tile(v, "arm-live-second")).toMatchObject({ on: null, word: "In dispute" });
    expect(tile(v, "arm-live-main").word).toBe("Armed");
    expect(v.overall).toBe("unknown");
  });
  it("a row that could not be read makes the verdict unknown, never all clear, and says how many", () => {
    const v = withTwo({ ok: true, data: { rows: [row("gap_hunter")], skipped: 1 } });
    expect(tile(v, "latch-gap_hunter").word).toBe("Clear");
    const unread = tile(v, "latch-gap_hunter@unread");
    expect(unread).toMatchObject({ on: null, word: "Not known", tone: "warn" });
    expect(unread.detail).toContain("1 account row");
    expect(v.sources.find((x) => x.key === "snap-gap_hunter@unread")?.state).toBe("unreadable");
    expect(v.overall).toBe("unknown");
    expect(withTwo(two(undefined, 2)).overall).toBe("unknown");
  });
  it("an unreadable row does not hide a kill or a latch that is on: the verdict is on", () => {
    expect(withTwo(two((r) => (r.state.latches = ["DAY_LOSS"]), 1)).overall).toBe("on");
    const kill = withTwo({ ok: true, data: { rows: [row("gap_hunter")], skipped: 1 } }, { control: control((c) => (c.kill.root = { state: 2, unreadable: false })) });
    expect(kill.overall).toBe("on");
  });
  it("an answer whose every row could not be read is unreadable, not \"no snapshot yet\"", () => {
    const v = withTwo({ ok: true, data: { rows: [], skipped: 1 } });
    expect(tile(v, "latch-gap_hunter")).toMatchObject({ on: null, word: "Unknown", tone: "warn" });
    expect(v.sources.find((x) => x.key === "snap-gap_hunter")?.state).toBe("unreadable");
    expect(v.overall).toBe("unknown");
    const none = withTwo({ ok: true, data: { rows: [], skipped: 0 } });
    expect(tile(none, "latch-gap_hunter").word).toBe("No snapshot yet");
  });
  it("a late second account's row is late on its own tiles: the verdict is stale, not clear", () => {
    const v = withTwo(two((r) => ((r.stale = true), (r.age_s = 120))));
    expect(tile(v, "latch-gap_hunter@live-main").word).toBe("Clear");
    expect(tile(v, "latch-gap_hunter@live-second").word).toBe("Clear, but late");
    expect(v.sources.find((x) => x.key === "snap-gap_hunter@live-second")?.stale).toBe(true);
    expect(v.overall).toBe("stale");
  });
  it("ages each account's row on its own in the browser", () => {
    // The second row is 70 s old against a 75 s limit; the first is 3 s old.
    const drawn = withTwo(two((r) => (r.age_s = 70)));
    expect(drawn.overall).toBe("clear");
    const later = ageSafetyView(drawn, 10);
    expect(tile(later, "latch-gap_hunter@live-second").word).toBe("Clear, but late");
    expect(tile(later, "latch-gap_hunter@live-main").word).toBe("Clear");
    expect(later.overall).toBe("stale");
    // An unreadable row stays unknown however long the page is open.
    expect(ageSafetyView(withTwo(two(undefined, 1)), 10).overall).toBe("unknown");
  });
});

describe("execution's pauses (entries_off_codes)", () => {
  const paused = (codes: string[], more: (r: SnapshotRow) => void = () => undefined) =>
    snap("options_clone", (r) => {
      r.state.entries_off_codes = codes as SnapshotRow["state"]["latches"];
      more(r);
    });
  it("is never all clear while execution pauses an engine's entries", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: paused(["ENTITLEMENT_LOST"]) }, market: "open" }));
    expect(v.overall).toBe("held");
    expect(v.heldCount).toBe(1);
    expect(tile(v, "latch-options_clone")).toMatchObject({ on: false, held: true, word: "Entries held", tone: "warn" });
    expect(tile(v, "latch-options_clone").detail).toContain("ENTITLEMENT_LOST: market data cannot prove its SIP and OPRA feeds");
    expect(v.heldUrgent).toBe(true);
  });
  it("is calm, not urgent, while the market is closed", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: paused(["BROKER_CLOCK_STALE"]) }, market: "closed" }));
    expect(v.overall).toBe("held");
    expect(v.heldUrgent).toBe(false);
    expect(tile(v, "latch-options_clone").tone).toBe("neutral");
  });
  it("a latch still wins, and the pause is said beside it", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: paused(["PAGE_LOST"], (r) => (r.state.latches = ["DAY_LOSS"])) } }));
    expect(v.overall).toBe("on");
    expect(tile(v, "latch-options_clone")).toMatchObject({ on: true, word: "Latched" });
    expect(tile(v, "latch-options_clone").detail).toMatch(/DAY_LOSS.*PAGE_LOST/);
    expect(tile(v, "latch-options_clone").detail).not.toContain("no kill or latch is set");
  });
  it("goes late with its snapshot only, not with the control state", () => {
    const late = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: paused(["ENTITLEMENT_LOST"], (r) => ((r.stale = true), (r.age_s = 400))) } }));
    expect(late.overall).toBe("stale");
    expect(tile(late, "latch-options_clone").word).toBe("Entries held, but late");
    const lateControl = safetyView(input({ control: control((c) => (c.as_of = new Date(NOW.getTime() - 120_000).toISOString())), snapshots: { gap_hunter: snap("gap_hunter"), options_clone: paused(["ENTITLEMENT_LOST"]) } }));
    expect(tile(lateControl, "latch-options_clone").word).toBe("Entries held");
  });
  it("an empty list is no pause", () => {
    expect(safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter"), options_clone: paused([]) } })).overall).toBe("clear");
  });
});

describe("a position without a stop at the broker is never under an all-clear", () => {
  const bare = (r: SnapshotRow) => { r.state.positions[0]!.protected_at_broker = false; r.state.positions[0]!.stop_order_ids = []; };
  const gap = (over: (r: SnapshotRow) => void, more: Partial<SafetyInput> = {}) => safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", over), options_clone: snap("options_clone") }, ...more }));

  it("draws no tile when every position has its stop", () => {
    const v = safetyView(input());
    expect(v.tiles.some((t) => t.kind === "protect")).toBe(false);
    expect(v).toMatchObject({ overall: "clear", unprotectedCount: 0, switchesClear: true });
  });
  it("is the verdict, with its own tile first, while every switch reads off", () => {
    const v = gap(bare);
    expect(v).toMatchObject({ overall: "unprotected", unprotectedCount: 1, unprotectedLate: false, switchesClear: true, onCount: 0 });
    expect(v.tiles[0]).toMatchObject({ key: "protect-gap_hunter", word: "Not protected", tone: "bad" });
  });
  it("outranks what is only not known, but a switch that is on keeps the word", () => {
    expect(gap(bare, { control: { ok: false } })).toMatchObject({ overall: "unprotected", switchesClear: false });
    expect(gap((r) => (bare(r), (r.state.latches = ["DAY_LOSS"])))).toMatchObject({ overall: "on", unprotectedCount: 1 });
  });
  it("stays said when its snapshot is late, at the draw or later in the browser", () => {
    for (const v of [gap((r) => (bare(r), (r.stale = true), (r.age_s = 120))), ageSafetyView(gap(bare), 500)]) {
      expect(v).toMatchObject({ overall: "unprotected", unprotectedLate: true, switchesClear: false });
      expect(tile(v, "protect-gap_hunter").detail).toContain("last heard");
    }
  });
  it("a flag with no stop id is not known: not an all-clear, and not called unprotected", () => {
    const v = gap((r) => (r.state.positions[0]!.stop_order_ids = []));
    expect(v).toMatchObject({ overall: "unknown", unprotectedCount: 0 });
    expect(tile(v, "protect-gap_hunter")).toMatchObject({ on: null, word: "Stop not confirmed" });
  });
  it("counts every account's row, and says an unconfirmed position beside a bare one", () => {
    const one = (snap("gap_hunter", bare) as { ok: true; data: { rows: SnapshotRow[] } }).data.rows[0]!;
    const two = structuredClone(one);
    two.account_ref = "live-second";
    two.state.positions.push({ ...two.state.positions[0]!, protected_at_broker: true, stop_order_ids: [] });
    const v = safetyView(input({ snapshots: { gap_hunter: { ok: true, data: { rows: [one, two] } }, options_clone: snap("options_clone") } }));
    expect(v.unprotectedCount).toBe(2);
    expect(tile(v, "protect-gap_hunter@live-second").detail).toMatch(/1 position has no protective stop.*not confirmed/);
  });
});

describe("a position the broker holds and no engine lists is never under an all-clear", () => {
  const both = (count: number | null, over: (r: SnapshotRow) => void = () => undefined) => {
    const at = (r: SnapshotRow) => { r.account.brokerPositionCount = count; over(r); };
    return safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", at), options_clone: snap("options_clone", at) } }));
  };
  const flat = (r: SnapshotRow) => void (r.state.positions = []);
  const KEY = "protect-broker@live-main";

  it("delivered shares with every engine flat: the stop is not known, and that is the only thing in question", () => {
    const v = both(1, flat);
    expect(v).toMatchObject({ overall: "unknown", unlistedCount: 1, onlyUnlisted: true, unlistedLate: false, unprotectedCount: 0, switchesClear: true });
    expect(v.tiles[0]).toMatchObject({ key: KEY, on: null, tone: "warn", word: "Stop not known" });
    expect(v.tiles[0]!.detail).toContain("1 position that no engine lists");
  });
  it("counts only the excess over what the engines list", () => {
    expect(both(1)).toMatchObject({ overall: "clear", unlistedCount: 0 });
    expect(both(0, flat)).toMatchObject({ overall: "clear", unlistedCount: 0 });
    expect(both(3)).toMatchObject({ overall: "unknown", unlistedCount: 2 });
  });
  it("two engines in one instrument are one position at the broker, so they do not hide a second one", () => {
    const same = (r: SnapshotRow) => void (r.state.positions = structuredClone((snap("gap_hunter") as { ok: true; data: { rows: SnapshotRow[] } }).data.rows[0]!.state.positions));
    expect(both(1, same).overall).toBe("clear");
    expect(both(2, same)).toMatchObject({ overall: "unknown", unlistedCount: 1 });
  });
  it("rows read either side of a fill are not a stray position", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (flat(r), (r.account.brokerPositionCount = 0))), options_clone: snap("options_clone", (r) => (r.account.brokerPositionCount = 1)) } }));
    expect(v.overall).toBe("clear");
  });
  it("a count execution did not send is not known, never taken as none", () => {
    const v = both(null);
    expect(v).toMatchObject({ overall: "unknown", unlistedCount: 0, onlyUnlisted: false });
    expect(tile(v, KEY)).toMatchObject({ on: null, word: "Not known" });
  });
  it("an unread source beside it is still said to be missing, and a kill or a bare position keeps the word", () => {
    const count = (r: SnapshotRow) => void (r.account.brokerPositionCount = 2);
    expect(safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", count), options_clone: { ok: false } } }))).toMatchObject({ overall: "unknown", unlistedCount: 0, onlyUnlisted: false, switchesClear: false });
    expect(both(2, (r) => void (r.state.latches = ["DAY_LOSS"])).overall).toBe("on");
    expect(both(2, (r) => r.state.positions.forEach((p) => (p.protected_at_broker = false))).overall).toBe("unprotected");
  });
  it("is judged per account: one account's count does not cover another's", () => {
    const two = (snap("gap_hunter", (r) => (flat(r), (r.account_ref = "live-second"))) as { ok: true; data: { rows: SnapshotRow[] } }).data.rows[0]!;
    const one = (snap("gap_hunter") as { ok: true; data: { rows: SnapshotRow[] } }).data.rows[0]!;
    const v = safetyView(input({ snapshots: { gap_hunter: { ok: true, data: { rows: [one, two] } }, options_clone: snap("options_clone") } }));
    expect(tile(v, "protect-broker@live-second").unlisted).toBe(1);
    expect(v.tiles.some((t) => t.key === KEY)).toBe(false);
  });
  it("says the count cannot be compared while an engine's rows were not all read, never that no engine lists it", () => {
    const one = snap("gap_hunter") as { ok: true; data: { rows: SnapshotRow[] } };
    const excess = snap("gap_hunter", (r) => void (r.account.brokerPositionCount = 2)) as typeof one;
    for (const other of [{ ok: false }, { ok: false, missing: true }, { ok: true, data: { rows: [], skipped: 1 } }] as SafetyInput["snapshots"][string][]) {
      const t = tile(safetyView(input({ snapshots: { gap_hunter: excess, options_clone: other } })), KEY);
      expect(t).toMatchObject({ on: null, word: "Not known" });
      expect(t.unlisted).toBeUndefined();
      expect(t.detail).toContain("Not every engine's snapshot is here to compare");
    }
    const stray = snap("gap_hunter", (r) => ((r.account.brokerPositionCount = 2), (r.state.health = { status: "degraded", codes: ["UNKNOWN_POSITION"] })));
    expect(tile(safetyView(input({ snapshots: { gap_hunter: stray, options_clone: { ok: false } } })), KEY).detail).toContain("check at the broker now");
    // Nothing in excess: nothing to compare, and the unread engine is said by its own tile.
    expect(safetyView(input({ snapshots: { gap_hunter: one, options_clone: { ok: false } } })).tiles.some((t) => t.key === KEY)).toBe(false);
  });
  it("a stop that is not confirmed beside it is not left out of what is not known", () => {
    const v = both(2, (r) => r.state.positions.forEach((p) => (p.stop_order_ids = [])));
    expect(v).toMatchObject({ overall: "unknown", unlistedCount: 1, onlyUnlisted: false });
  });
  it("is what was last heard once a snapshot is late, at the draw or as the page ages", () => {
    const old = both(1, (r) => (flat(r), (r.age_s = 100), (r.stale = true)));
    for (const v of [old, ageSafetyView(both(1, flat), 500)]) {
      expect(v).toMatchObject({ overall: "unknown", unlistedCount: 1, unlistedLate: true, switchesClear: false });
      expect(tile(v, KEY).detail).toContain("this is what was last heard");
    }
  });
});

describe("a stop that covers part of a position is not called no stop", () => {
  it("says not fully protected, and counts the ones with none", () => {
    expect(bareWords(1, 1)).toBe("1 position is not fully protected at the broker. A stop on record may be missing or cover only part of it.");
    expect(bareWords(1, 0)).toBe("1 position has no protective stop at the broker.");
    expect(bareWords(2, 1)).toBe("2 positions are not fully protected at the broker, 1 of them with no stop on record. A stop on record may be missing or cover only part of it.");
    expect(bareWords(1, 1, true)).toBe("1 position was not fully protected at the broker when last heard. A stop on record may be missing or cover only part of it.");
    expect(bareWords(2, 0, true)).toBe("2 positions had no protective stop at the broker when last heard.");
  });
  it("one of each keeps the stronger word", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => {
      const p = r.state.positions[0]!;
      r.state.positions = [{ ...p, protected_at_broker: false }, { ...p, symbol: "OTHER", protected_at_broker: false, stop_order_ids: [] }];
      r.account.brokerPositionCount = 2;
    }), options_clone: snap("options_clone", (r) => void (r.account.brokerPositionCount = 2)) } }));
    expect(tile(v, "protect-gap_hunter").word).toBe("Not protected");
  });
  it("is still red and still the verdict", () => {
    const v = safetyView(input({ snapshots: { gap_hunter: snap("gap_hunter", (r) => (r.state.positions[0]!.protected_at_broker = false)), options_clone: snap("options_clone") } }));
    expect(v).toMatchObject({ overall: "unprotected", unprotectedCount: 1, partlyCount: 1 });
    expect(tile(v, "protect-gap_hunter")).toMatchObject({ word: "Not fully protected", tone: "bad" });
  });
});
