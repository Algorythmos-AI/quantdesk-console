import { describe, expect, it } from "vitest";
import { deskBanner, deskStateOf, heldAfter, type DeskStateRead } from "@/lib/desk-state";
import type { ControlState } from "@/lib/types";

const now = new Date("2026-01-05T15:00:00Z");
const record = (expires: string) => ({ expires_at: expires }) as unknown as NonNullable<ControlState["arms"][number]["record"]>;
const control = (over: Partial<ControlState> = {}): ControlState => ({
  as_of: "2026-01-05T14:59:57Z",
  arms: [{ account_ref: "live-main", armed: true, record: record("2026-01-05T19:00:00Z"), seq: 4 }],
  kill: { root: { state: null, unreadable: false }, engines: { gap_hunter: { state: null, unreadable: false, source: null }, options_clone: { state: null, unreadable: false, source: null } } },
  audit_head: { seq: 4, hash: "h" },
  ...over,
});
const read = (c: ControlState) => deskStateOf({ ok: true, data: c }, now);

describe("what one read of the control state says for the top line", () => {
  it("armed accounts, no kill, and the age of the document", () => {
    expect(read(control())).toEqual({ kills: [], armed: ["live-main"], endsInS: { "live-main": 14_400 }, ageS: 3 });
  });
  it("counts the arming window from the draw, so a read that answers late does not shorten it", () => {
    // Drawn at 14:59:40, answered at 15:00:00: four hours and twenty seconds from the draw to 19:00.
    const drawn = Date.parse("2026-01-05T14:59:40Z");
    expect(deskStateOf({ ok: true, data: control() }, now, drawn)!.endsInS).toEqual({ "live-main": 14_420 });
  });
  it("an arming whose window has ended, or that is off, is not armed", () => {
    expect(read(control({ arms: [{ account_ref: "live-main", armed: true, record: record("2026-01-05T14:00:00Z"), seq: 4 }] }))!.armed).toEqual([]);
    expect(read(control({ arms: [{ account_ref: "live-main", armed: false, record: null, seq: null }] }))!.armed).toEqual([]);
  });
  it("a root kill is said once, not again for every engine it stops", () => {
    const c = control({ kill: { root: { state: 2, unreadable: false }, engines: { gap_hunter: { state: 2, unreadable: false, source: "root" }, options_clone: { state: 2, unreadable: false, source: "root" } } } });
    expect(read(c)!.kills).toEqual([{ where: "root", level: 2 }]);
  });
  it("an engine's own kill is said, beside the root kill when both are on", () => {
    const c = control({ kill: { root: { state: 1, unreadable: false }, engines: { gap_hunter: { state: 1, unreadable: false, source: "root" }, options_clone: { state: 3, unreadable: false, source: "root+engine" } } } });
    expect(read(c)!.kills).toEqual([{ where: "root", level: 1 }, { where: "options_clone", level: 3 }]);
    const own = control({ kill: { root: { state: null, unreadable: false }, engines: { gap_hunter: { state: 2, unreadable: false, source: "engine" } } } });
    expect(read(own)!.kills).toEqual([{ where: "gap_hunter", level: 2 }]);
  });
  it("a kill file that cannot be read counts as a kill", () => {
    expect(read(control({ kill: { root: { state: null, unreadable: true }, engines: {} } }))!.kills).toEqual([{ where: "root", level: null }]);
  });
  it("a failed read is no state at all, and a document with no usable time has no age", () => {
    expect(deskStateOf({ ok: false }, now)).toBeNull();
    expect(read(control({ as_of: "not a time" }))!.ageS).toBeNull();
  });
});

describe("the armed and kill line at the top of every page", () => {
  const idle: DeskStateRead = { kills: [], armed: [], endsInS: {}, ageS: 2 };
  const armed: DeskStateRead = { kills: [], armed: ["live-main"], endsInS: { "live-main": 3600 }, ageS: 2 };
  const killed: DeskStateRead = { kills: [{ where: "root", level: 3 }], armed: ["live-main"], endsInS: { "live-main": 3600 }, ageS: 2 };

  it("armed, with its age", () => {
    expect(deskBanner(armed, 4)).toMatchObject({ state: "armed", word: "Armed: live-main", age: "read 6 s ago" });
    expect(deskBanner(armed, 4).line).toMatch(/^The control state shows no kill\./);
  });
  it("not armed and no kill, only from a read that is not late", () => {
    expect(deskBanner(idle, 0)).toMatchObject({ state: "idle", word: "Not armed", age: "read 2 s ago" });
  });
  it("a kill is the headline, in the tone of a switch that is on, and says whether trading is armed", () => {
    expect(deskBanner(killed, 1)).toMatchObject({ state: "kill", tone: "bad", word: "Kill 3 on every engine", line: "Trading is armed on live-main." });
    expect(deskBanner({ kills: [{ where: "root", level: 1 }, { where: "options_clone", level: null }], armed: [], endsInS: {}, ageS: 0 }, 0).word).toBe("Kill 1 on every engine; Kill file unreadable (counts as kill 1) on options clone");
  });
  it("a kill stays shown however old the read is, and says the rest may have changed", () => {
    const v = deskBanner(killed, 600);
    expect(v).toMatchObject({ state: "kill", word: "Kill 3 on every engine", age: "read 10 min ago" });
    expect(v.line).toMatch(/read is late.*kill is shown until a new read says otherwise/);
  });
  it("a late read is never 'not armed' or 'armed': it is not known now, and not an all-clear", () => {
    for (const r of [idle, armed]) {
      const v = deskBanner(r, 29);
      expect(v.state, "31 s old").toBe("unknown");
      expect(v.word).toBe("Not known now");
      expect(v.line).toMatch(/not known now\. This is not an all-clear\./);
    }
    expect(deskBanner(idle, 28).state).toBe("idle");
    expect(deskBanner(armed, 600).line).toContain("showed trading armed on live-main and no kill");
  });
  it("a read with no usable time is not known now either", () => {
    expect(deskBanner({ kills: [], armed: [], endsInS: {}, ageS: null }, 0)).toMatchObject({ state: "unknown", age: "read, age not known" });
  });
  it("speaks for the control state alone: no kill is never said of the whole desk", () => {
    for (const r of [idle, armed]) expect(deskBanner(r, 0).line).not.toMatch(/No kill is on/);
  });
  it("a failed read, and a read still on its way, are not known, and never an all-clear", () => {
    for (const r of [null, "reading"] as const) {
      const v = deskBanner(r, 0);
      expect(v.state).toBe("unknown");
      expect(v.line).toMatch(/not known/);
      expect(v.line).toContain("not an all-clear");
      expect(`${v.word} ${v.line}`).not.toMatch(/Not armed|shows no kill/);
    }
  });
});

describe("what the top line holds from one draw to the next", () => {
  const idle: DeskStateRead = { kills: [], armed: [], endsInS: {}, ageS: 1 };
  const killed: DeskStateRead = { kills: [{ where: "root", level: 2 }], armed: [], endsInS: {}, ageS: 1 };

  it("the newest read replaces the one held, and an answer from an older draw is left out", () => {
    const first = heldAfter(null, idle, 100);
    expect(first).toEqual({ read: idle, stamp: 100, failedSince: false });
    expect(heldAfter(first, killed, 200)).toEqual({ read: killed, stamp: 200, failedSince: false });
    expect(heldAfter(heldAfter(first, killed, 200), idle, 150).read).toBe(killed);
  });
  it("a failed read is not known: an 'armed' or a 'not armed' read before it is not repeated", () => {
    expect(heldAfter(heldAfter(null, idle, 100), null, 200)).toEqual({ read: null, stamp: 200, failedSince: false });
    expect(heldAfter(null, null, 100).read).toBeNull();
  });
  it("a kill that was read is not taken off by a read that failed: it stays, said as from the read before, with its own age", () => {
    const h = heldAfter(heldAfter(null, killed, 100), null, 200);
    expect(h).toEqual({ read: killed, stamp: 100, failedSince: true });
    const v = deskBanner(h.read, 12, h.failedSince);
    expect(v).toMatchObject({ state: "kill", word: "Kill 2 on every engine", age: "read 13 s ago" });
    expect(v.line).toMatch(/newest read of the control state failed.*shown until a new read says otherwise/);
    // The next read that succeeds says what is so now.
    expect(heldAfter(h, idle, 300)).toEqual({ read: idle, stamp: 300, failedSince: false });
  });
});

describe("the arming window, counted down in the strip", () => {
  const armed: DeskStateRead = { kills: [], armed: ["live-main"], endsInS: { "live-main": 3600 }, ageS: 2 };
  it("counts down from the read, by the time since the draw", () => {
    expect(deskBanner(armed, 0).armEnds).toBe("arming ends in 1 h 00 min");
    expect(deskBanner(armed, 20).armEnds).toBe("arming ends in 59 min");
  });
  it("an arming whose window ends while the page is open is no longer armed", () => {
    // The read is not late yet: the window simply ended.
    const short: DeskStateRead = { ...armed, endsInS: { "live-main": 5 } };
    expect(deskBanner(short, 6)).toMatchObject({ state: "idle", word: "Not armed", armEnds: null });
  });
  it("with two accounts armed, names the one whose window ends first", () => {
    const two: DeskStateRead = { kills: [], armed: ["live-a", "live-b"], endsInS: { "live-a": 7200, "live-b": 1200 }, ageS: 0 };
    expect(deskBanner(two, 0).armEnds).toBe("arming of live-b ends in 20 min");
  });
  it("says no end when the read is late, or not known", () => {
    expect(deskBanner(armed, 120).armEnds).toBeNull();
    expect(deskBanner(null, 0).armEnds).toBeNull();
    expect(deskBanner("reading", 0).armEnds).toBeNull();
  });
});
