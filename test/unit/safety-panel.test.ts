import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SafetyPanel } from "@/components/client/safety-panel";
import { stampNow } from "@/lib/stamp";
import { safetyView, type SafetyInput } from "@/lib/safety";
import type { ControlState, SnapshotRow } from "@/lib/types";
import { buildFixtures } from "../fixtures/data";

const NOW = new Date("2026-12-01T15:00:00Z");

function view(over: (gap: SnapshotRow, control: ControlState, clone: SnapshotRow) => void, atBroker = 1) {
  const fx = structuredClone(buildFixtures(NOW.getTime()));
  const row = (e: string) => {
    const r = (fx.snapshots[e] as { snapshots: SnapshotRow[] }).snapshots[0]!;
    r.account = { grossUsd: 10.5, brokerPositionCount: atBroker };
    return r;
  };
  const control = fx.control as unknown as ControlState;
  const gap = row("gap_hunter");
  const clone = row("options_clone");
  over(gap, control, clone);
  const input: SafetyInput = { control: { ok: true, data: control }, snapshots: { gap_hunter: { ok: true, data: { rows: [gap] } }, options_clone: { ok: true, data: { rows: [clone] } } }, engines: ["gap_hunter", "options_clone"], now: NOW };
  return safetyView(input);
}
const draw = (v: ReturnType<typeof view>, earlier = false) => renderToStaticMarkup(h(SafetyPanel, { view: v, stamp: stampNow(), earlier }));
const bare = (r: SnapshotRow) => {
  r.state.positions[0]!.protected_at_broker = false;
  r.state.positions[0]!.stop_order_ids = [];
};

describe("the safety panel's sentence beside an unprotected position", () => {
  it("says every switch reads off only when they do", () => {
    expect(draw(view(bare))).toContain("Every switch reads off.");
    const held = draw(view((r) => (bare(r), (r.state.entries_off_codes = ["BROKER_CLOCK_STALE"]))));
    expect(held).toContain("The switches are not all clear either");
    expect(held).not.toContain("Every switch reads off.");
  });
  it("does not repeat what the switches read from an earlier draw, and keeps the red verdict", () => {
    const x = draw(view(bare), true);
    expect(x).toContain('data-overall="unprotected"');
    expect(x).toContain("The switches are being read again.");
    expect(x).not.toContain("Every switch reads off.");
    expect(x).not.toContain("Switches that read off");
    expect(x).toContain("opacity-60");
    expect(draw(view(bare))).not.toContain("opacity-60");
  });
  it("names a position no engine lists beside it, and still says the switches read off", () => {
    const x = draw(view((r) => (bare(r), (r.account.brokerPositionCount = 2)), 2));
    expect(x).toContain("The broker holds 1 position that no engine lists. Every switch reads off.");
    expect(x).not.toContain("The switches are not all clear either");
  });
  it("names a stop that is not confirmed beside both", () => {
    const x = draw(view((r, _c, other) => {
      other.state.positions = [{ ...structuredClone(r.state.positions[0]!), symbol: "OTHER", occ: null, stop_order_ids: [] }];
      bare(r);
    }, 3));
    expect(x).toContain("The broker holds 1 position that no engine lists. Not every position&#x27;s stop is known: the tiles say why. Every switch reads off.");
  });
  it("says to check now, and nothing of a close, once execution has confirmed the stray position", () => {
    const stray = (code: string) => draw(view((r) => ((r.state.positions = []), (r.state.health = { status: "degraded", codes: [code] }))));
    for (const code of ["UNKNOWN_POSITION", "SHORT_POSITION"]) {
      expect(stray(code)).toContain("check at the broker now.");
      expect(stray(code)).not.toContain("just closed");
    }
    expect(stray("UNKNOWN_POSITION_UNCONFIRMED")).toContain("just closed");
  });
  it("names a late control state beside it", () => {
    const x = draw(view((r, c) => ((r.state.positions = []), (c.as_of = new Date(NOW.getTime() - 40_000).toISOString()))));
    expect(x).toContain("Another source is late");
    expect(draw(view((r) => void (r.state.positions = [])))).not.toContain("Another source is late");
  });
  it("names the position no engine lists instead of a missing source", () => {
    const x = draw(view((r) => void (r.account.brokerPositionCount = 0, r.state.positions = [])));
    expect(x).toContain('data-overall="clear"');
    const y = draw(view((r) => void (r.state.positions = [])));
    expect(y).toContain('data-overall="unknown"');
    expect(y).toContain("The broker holds 1 position that no engine lists");
    expect(y).not.toContain("At least one source is missing");
    expect(y).not.toContain("All clear");
    expect(y).toContain("Switches that read off"); // they were read: only the one tile is in question
    expect(y).toContain("It may be one an engine has just closed");
    const again = draw(view((r) => void (r.state.positions = [])), true);
    expect(again).not.toContain("Switches that read off");
    expect(again).toContain("it is being read again");
  });
  it("says the rest that is wrong beside it, and that a late answer is what was last heard", () => {
    const x = draw(view((r) => ((r.state.positions = []), (r.state.entries_off_codes = ["BROKER_CLOCK_STALE"]))));
    expect(x).toContain("New entries are also held");
    expect(x).not.toContain("Execution also reports a problem");
    const sick = draw(view((r) => ((r.state.positions = []), (r.state.health = { status: "degraded", codes: ["UNKNOWN_ORDER"] }))));
    expect(sick).toContain("Execution also reports a problem: the tile says which.");
    const late = draw(view((r) => ((r.state.positions = []), (r.age_s = 100), (r.stale = true))));
    expect(late).toContain("When last heard, the broker held 1 position that no engine listed.");
    expect(late).not.toContain("within about a minute");
  });
});
