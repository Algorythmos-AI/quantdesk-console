import { describe, expect, it } from "vitest";
import { safetyView, type Read, type SafetyInput } from "@/lib/safety";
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
  });
  it("says the arming window and an expired arming", () => {
    expect(tile(safetyView(input()), "arm-live-main").word).toBe("Armed");
    const expired = safetyView(input({ now: new Date("2026-12-02T15:00:00Z") }));
    expect(tile(expired, "arm-live-main").word).toBe("In dispute");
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
  });
  it("every tile carries a word, not colour alone", () => {
    for (const t of safetyView(input()).tiles) expect(t.word.length).toBeGreaterThan(0);
  });
});
