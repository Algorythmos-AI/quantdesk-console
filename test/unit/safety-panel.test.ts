import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SafetyPanel } from "@/components/client/safety-panel";
import { stampNow } from "@/lib/stamp";
import { safetyView, type SafetyInput } from "@/lib/safety";
import type { ControlState, SnapshotRow } from "@/lib/types";
import { buildFixtures } from "../fixtures/data";

const NOW = new Date("2026-12-01T15:00:00Z");

function view(over: (gap: SnapshotRow, control: ControlState) => void) {
  const fx = structuredClone(buildFixtures(NOW.getTime()));
  const row = (e: string) => {
    const r = (fx.snapshots[e] as { snapshots: SnapshotRow[] }).snapshots[0]!;
    r.account = { grossUsd: 10.5, brokerPositionCount: 1 };
    return r;
  };
  const control = fx.control as unknown as ControlState;
  const gap = row("gap_hunter");
  over(gap, control);
  const input: SafetyInput = { control: { ok: true, data: control }, snapshots: { gap_hunter: { ok: true, data: { rows: [gap] } }, options_clone: { ok: true, data: { rows: [row("options_clone")] } } }, engines: ["gap_hunter", "options_clone"], now: NOW };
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
    expect(draw(view((r) => void (r.state.positions = [])), true)).not.toContain("Switches that read off");
  });
});
