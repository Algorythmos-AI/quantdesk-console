import { describe, expect, it } from "vitest";
import { closeOn, marketAt } from "@/lib/desk-data";
import { SNAPSHOT_LATE_AFTER_S } from "@/lib/freshness";
import { hero } from "@/lib/now-state";
import { ageSafetyView, CONTROL_LATE_AFTER_S, killReading, safetyView, type Read, type SafetyInput } from "@/lib/safety";
import type { Calendar, ControlState, KillFile, SnapshotRow } from "@/lib/types";
import { buildFixtures } from "../fixtures/data";

// Execution's own hold. With no kill file, execution reports kill state 1 for an engine whose heartbeat is older than
// 30 s or never came (the options clone is parked, so it never beats), or while the market halt is on or unreadable.
// The console says "Entries held" and why: never "In dispute", never "Kill switch on", never "All clear".

const NOW = new Date("2026-12-01T15:00:00Z");
const fx = buildFixtures(NOW.getTime());
// The account figures as the reads layer hands them over, not as the api spells them.
for (const v of Object.values(fx.snapshots)) (v as { snapshots: SnapshotRow[] }).snapshots[0]!.account = { grossUsd: 10.5, brokerPositionCount: 1 };
const OFF: KillFile = { state: null, unreadable: false };
const ON: KillFile = { state: 1, unreadable: false };
const E = "options_clone";

const control = (over: (c: ControlState) => void = () => undefined): Read<ControlState> => {
  const c = structuredClone(fx.control) as unknown as ControlState;
  over(c);
  return { ok: true, data: c };
};
const row = (over: (r: SnapshotRow) => void = () => undefined): SnapshotRow => {
  const r = structuredClone((fx.snapshots[E] as { snapshots: SnapshotRow[] }).snapshots[0]!);
  over(r);
  return r;
};
const held = (heartbeat: number | null, extra: (r: SnapshotRow) => void = () => undefined) =>
  row((r) => {
    r.state.kill_state = 1;
    r.state.slo.heartbeat_age_s = heartbeat;
    extra(r);
  });
const view = (r: SnapshotRow, over: Partial<SafetyInput> = {}) =>
  safetyView({
    control: control(),
    snapshots: { gap_hunter: { ok: true, data: { rows: [structuredClone((fx.snapshots.gap_hunter as { snapshots: SnapshotRow[] }).snapshots[0]!)] } }, [E]: { ok: true, data: { rows: [r] } } },
    engines: ["gap_hunter", E],
    now: NOW,
    market: "open",
    ...over,
  });
const tile = (v: ReturnType<typeof safetyView>, key = `kill-${E}`) => v.tiles.find((t) => t.key === key)!;
const disarmed = control((c) => void (c.arms[0]!.armed = false));

describe("the case matrix for one engine's kill", () => {
  it("file off, snapshot 0: off", () => {
    expect(killReading(OFF, 0, 1, false)).toEqual({ kind: "off" });
  });
  it("file on, snapshot 1 or more: on", () => {
    expect(killReading(ON, 1, 1, false)).toMatchObject({ kind: "on", state: 1, unconfirmed: false });
    expect(killReading({ state: 3, unreadable: false }, 3, 1, false)).toMatchObject({ kind: "on", state: 3 });
  });
  it("file off, snapshot 1, no heartbeat ever or an old one: held for no heartbeat", () => {
    expect(killReading(OFF, 1, null, false)).toEqual({ kind: "held", cause: "no_heartbeat", heartbeatS: null });
    expect(killReading(OFF, 1, 31, false)).toEqual({ kind: "held", cause: "no_heartbeat", heartbeatS: 31 });
  });
  it("file off, snapshot 1, a current heartbeat: held for another cause", () => {
    expect(killReading(OFF, 1, 30, false)).toEqual({ kind: "held", cause: "other" });
    expect(killReading(OFF, 1, 2, true)).toEqual({ kind: "held", cause: "other" });
  });
  it("file off, snapshot 2 or 3: in dispute, fresh or late", () => {
    expect(killReading(OFF, 2, 1, false)).toEqual({ kind: "dispute", snapKill: 2 });
    expect(killReading(OFF, 3, null, true)).toEqual({ kind: "dispute", snapKill: 3 });
  });
  it("file on, snapshot 0: on, unconfirmed while the snapshot is fresh, plain on once it is late", () => {
    expect(killReading(ON, 0, 1, false)).toMatchObject({ kind: "on", unconfirmed: true });
    expect(killReading(ON, 0, 1, true)).toMatchObject({ kind: "on", unconfirmed: false });
  });
  it("an unreadable file is on; an unreadable control state is unknown", () => {
    expect(killReading({ state: null, unreadable: true }, 0, 1, true)).toMatchObject({ kind: "on", state: 1, unreadable: true });
    expect(killReading(null, 1, null, false)).toEqual({ kind: "unknown" });
  });
});

describe("the held tile and the panel's word", () => {
  it("says Entries held with the reason, counts no switch as on, and is never all clear", () => {
    const v = view(held(null));
    const t = tile(v);
    expect(t).toMatchObject({ on: false, held: true, word: "Entries held", tone: "warn", conflict: false });
    expect(t.detail).toContain("No heartbeat from Options Clone since execution started");
    expect(t.detail).toContain("clearing one changes nothing");
    expect(t.detail).toContain("unless a market halt holds it too");
    expect(v).toMatchObject({ onCount: 0, unknownCount: 0, heldCount: 1, heldUrgent: true, overall: "held" });
  });
  it("names the heartbeat's age when there was one, and the other causes when it is current", () => {
    expect(tile(view(held(45))).detail).toContain("for 45 s when the snapshot was made");
    expect(tile(view(held(4))).detail).toContain("a market halt, a halt check it could not read, or a kill cleared after this snapshot");
  });
  it("is amber only while armed and the market is open or not known; calm otherwise, in other words", () => {
    expect(view(held(null), { market: null })).toMatchObject({ heldUrgent: true, overall: "held" });
    expect(tile(view(held(null), { market: "closed" })).tone).toBe("neutral");
    expect(view(held(null), { market: "closed" }).heldUrgent).toBe(false);
    const gap = structuredClone((fx.snapshots.gap_hunter as { snapshots: SnapshotRow[] }).snapshots[0]!);
    gap.state.armed = false;
    const idle = view(held(null, (r) => (r.state.armed = false)), { control: disarmed, snapshots: { gap_hunter: { ok: true, data: { rows: [gap] } }, [E]: { ok: true, data: { rows: [held(null, (r) => (r.state.armed = false))] } } } });
    expect(tile(idle, "arm-live-main").word).toBe("Not armed");
    expect(tile(idle).tone).toBe("neutral");
    expect(idle).toMatchObject({ heldUrgent: false, overall: "held" });
  });
  it("counts an arming in dispute as armed", () => {
    const v = view(held(null, (r) => (r.state.armed = false)));
    expect(tile(v, "arm-live-main").word).toBe("In dispute");
    expect(tile(v).tone).toBe("warn");
  });
  it("a late snapshot keeps the hold, says it is late, and outranks it with the late word", () => {
    const v = view(held(null, (r) => (r.age_s = SNAPSHOT_LATE_AFTER_S + 5)));
    expect(tile(v)).toMatchObject({ on: false, held: true, word: "Entries held, but late", tone: "warn", stale: true });
    expect(v.overall).toBe("stale");
  });
  it("goes late in the browser when its snapshot goes late", () => {
    const drawn = view(held(null, (r) => (r.age_s = SNAPSHOT_LATE_AFTER_S - 3)));
    expect(drawn.overall).toBe("held");
    const later = ageSafetyView(drawn, 5);
    expect(tile(later)).toMatchObject({ word: "Entries held, but late", stale: true });
    expect(later.overall).toBe("stale");
  });
  it("goes late in the browser when the control state goes late, though its snapshot is fresh", () => {
    // The control document is 25 s old when drawn and the snapshot brand new: 6 s later only the control state is late.
    const old = control((c) => void (c.as_of = new Date(NOW.getTime() - 25_000).toISOString()));
    const drawn = view(held(null, (r) => (r.age_s = 0)), { control: old });
    expect(drawn.overall).toBe("held");
    const later = ageSafetyView(drawn, CONTROL_LATE_AFTER_S - 25 + 1);
    expect(later.sources.find((s) => s.key === `snap-${E}`)!.stale).toBe(false);
    expect(tile(later)).toMatchObject({ word: "Entries held, but late", stale: true });
    expect(later.overall).not.toBe("held");
    expect(later.overall).not.toBe("clear");
  });
  it("a kill that is on outranks the hold everywhere", () => {
    const v = view(held(null), { control: control((c) => void (c.kill.engines[E] = { ...c.kill.engines[E]!, state: 1 })) });
    expect(tile(v)).toMatchObject({ on: true, word: "On, state 1" });
    expect(v.overall).toBe("on");
  });
});

describe("the now-state sentence for a held engine", () => {
  it("says Entries held and why, never Kill switch on or until the owner clears it", () => {
    const h = hero({ snapshot: held(null), kill: OFF, market: "open" });
    expect(h).toMatchObject({ word: "Entries held", tone: "warn" });
    expect(h.line).toContain("No heartbeat from Options Clone since execution started");
    expect(h.line).not.toContain("until the owner clears it");
  });
  it("is the short form beside the tile, which says the hold in full", () => {
    const h = hero({ snapshot: held(null), kill: OFF, market: "open" });
    expect(h.line).toBe("No heartbeat from Options Clone since execution started, so its new entries are held. No kill is set: the kill tile says why in full.");
    expect(hero({ snapshot: held(45), kill: OFF, market: "open" }).line).toContain("No heartbeat from Options Clone for 45 s when the snapshot was made, so its new entries are held.");
  });
  it("is calm while not armed or the market is closed", () => {
    expect(hero({ snapshot: held(null), kill: OFF, market: "closed" }).tone).toBe("neutral");
    expect(hero({ snapshot: held(null, (r) => (r.state.armed = false)), kill: OFF, market: "open" }).tone).toBe("neutral");
  });
  it("sits below a latch, a position without a stop and a health problem, so a standing hold hides none of them", () => {
    expect(hero({ snapshot: held(null, (r) => (r.state.latches = ["DAY_LOSS"])), kill: OFF }).word).toBe("Stopped by its limits");
    expect(hero({ snapshot: held(null, (r) => (r.state.health = { status: "down", codes: [] })), kill: OFF }).word).toBe("Down");
  });
  it("a kill on file is a kill, and one the snapshot does not show yet says so", () => {
    expect(hero({ snapshot: held(null), kill: ON }).word).toBe("Kill switch on");
    const unconfirmed = hero({ snapshot: row(), kill: ON });
    expect(unconfirmed.word).toBe("Kill switch on");
    expect(unconfirmed.line).toContain("does not show it yet");
  });
  it("kill state 2 or 3 with no file is a dispute, not a kill the owner can clear", () => {
    const h = hero({ snapshot: row((r) => (r.state.kill_state = 2)), kill: OFF });
    expect(h).toMatchObject({ word: "Kill state 2", tone: "bad" });
    expect(h.line).not.toContain("until the owner clears it");
  });
  it("a kill state with the control state unreadable says the cause is not known", () => {
    const h = hero({ snapshot: held(null), kill: null });
    expect(h).toMatchObject({ word: "Entries off", tone: "bad" });
    expect(h.line).toContain("not known");
    expect(h.line).not.toContain("until the owner clears it");
  });
});

describe("the market's state from the calendar", () => {
  const cal = (open: string | null, close: string | null): Calendar => ({ schema: "quantdesk/calendar@1", as_of: NOW.toISOString(), from: "2026-12-01", to: "2026-12-01", days: [{ date: "2026-12-01", open, close, half_day: false }] });
  it("is open between the day's open and close, closed outside and on a day with no session", () => {
    const c = cal("2026-12-01T09:30:00-05:00", "2026-12-01T16:00:00-05:00");
    expect(marketAt(c, NOW.getTime())).toBe("open");
    expect(marketAt(c, Date.parse("2026-12-01T14:29:00Z"))).toBe("closed");
    expect(marketAt(c, Date.parse("2026-12-01T21:00:00Z"))).toBe("closed");
    expect(marketAt(cal(null, null), NOW.getTime())).toBe("closed");
  });
  it("is not known with no calendar, no row for the day, or a time that cannot be read", () => {
    expect(marketAt(null, NOW.getTime())).toBeNull();
    expect(marketAt(cal("2026-12-01T09:30:00-05:00", "2026-12-01T16:00:00-05:00"), Date.parse("2026-12-03T15:00:00Z"))).toBeNull();
    expect(marketAt(cal("not a time", "2026-12-01T16:00:00-05:00"), NOW.getTime())).toBeNull();
    expect(marketAt(cal("2026-12-01T09:30:00-05:00", null), NOW.getTime())).toBeNull();
    expect(marketAt(cal(null, "2026-12-01T16:00:00-05:00"), NOW.getTime())).toBeNull();
  });
});

describe("times the desk reads in New York", () => {
  it("draws an instant as New York day and minute, and says when it cannot be read", async () => {
    const { nyStamp, nyDaysSince } = await import("@/lib/ny");
    expect(nyStamp("2026-12-14T19:51:18Z")).toBe("Mon, Dec 14, 14:51 New York");
    expect(nyStamp("nope")).toBe("time not readable");
    // A date alone stays that date: not midnight UTC shown as the evening before in New York.
    expect(nyStamp("2026-12-14")).toBe("Mon, Dec 14");
    expect(nyDaysSince("2026-12-07", Date.parse("2026-12-15T15:00:00Z"))).toBe(8);
    expect(nyDaysSince("2026-12-15T03:00:00Z", Date.parse("2026-12-15T15:00:00Z"))).toBe(1);
    expect(nyDaysSince("not a day", Date.parse("2026-12-15T15:00:00Z"))).toBeNull();
  });
  it("puts no raw ISO string in the arming tile", () => {
    const t = tile(view(row()), "arm-live-main");
    expect(t.detail).toMatch(/^Until \w{3}, \w{3} \d{1,2}, \d{2}:\d{2} New York$/);
  });
});

describe("an engine's headline during execution's pause", () => {
  const paused = (codes: string[]) => row((r) => void (r.state.entries_off_codes = codes as SnapshotRow["state"]["latches"]));
  it("says Entries held, with the pause's reason, never Armed, flat", () => {
    const h = hero({ snapshot: paused(["ENTITLEMENT_LOST"]), kill: OFF, market: "open" });
    expect(h.word).toBe("Entries held");
    expect(h.line).toContain("ENTITLEMENT_LOST");
  });
  it("a latch is still said first", () => {
    const r = paused(["ENTITLEMENT_LOST"]);
    r.state.latches = ["DAY_LOSS"];
    expect(hero({ snapshot: r, kill: OFF }).word).toBe("Stopped by its limits");
  });
});

describe("a pause while in a trade", () => {
  it("says both: the trade and that new entries are held", () => {
    const r = row((x) => void (x.state.entries_off_codes = ["ENTITLEMENT_LOST"] as SnapshotRow["state"]["latches"]));
    r.state.positions = [{ asset_class: "stock", symbol: "X", occ: null, qty: 1, avg_price: 1, protected_at_broker: true, stop_order_ids: ["s"] } as SnapshotRow["state"]["positions"][number]];
    const h = hero({ snapshot: r, kill: OFF, market: "open" });
    expect(h.word).toBe("In a trade, entries held");
    expect(h.line).toBe("1 position, all protected at the broker. New entries paused: ENTITLEMENT_LOST.");
  });
});

describe("today's close, from the calendar's own row for the day", () => {
  const cal = (date: string, close: string | null): Calendar => ({ schema: "quantdesk/calendar@1", as_of: NOW.toISOString(), from: date, to: date, days: [{ date, open: close === null ? null : `${date}T09:30:00-05:00`, close, half_day: false }] });
  const at = Date.parse("2026-12-24T15:00:00Z");
  it("reads a half day's close in New York time, whatever offset it is written in", () => {
    expect(closeOn(cal("2026-12-24", "2026-12-24T13:00:00-05:00"), at)).toBe("13:00");
    expect(closeOn(cal("2026-12-24", "2026-12-24T18:00:00Z"), at)).toBe("13:00");
  });
  it("is not known with no calendar, no row for the day, no session, or a time that cannot be read", () => {
    expect(closeOn(null, at)).toBeNull();
    expect(closeOn(cal("2026-12-23", "2026-12-23T16:00:00-05:00"), at)).toBeNull();
    expect(closeOn(cal("2026-12-24", null), at)).toBeNull();
    expect(closeOn(cal("2026-12-24", "soon"), at)).toBeNull();
  });
});
