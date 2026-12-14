import type { Desk } from "./desk-data";
import { safetyView, type Read, type SafetyView } from "./safety";
import { isNoneYet } from "./sources";

/** The safety view of a loaded desk: a failed read is "not ok", never an empty success. */
export function deskSafety(d: Desk): SafetyView {
  const snapshots: Record<string, Read<{ rows: import("./types").SnapshotRow[] }>> = {};
  for (const [e, r] of Object.entries(d.snapshots)) snapshots[e] = r.ok ? { ok: true, data: r.data } : { ok: false, missing: isNoneYet(r) };
  return safetyView({
    control: d.control.ok ? { ok: true, data: d.control.data } : { ok: false },
    snapshots,
    engines: d.engines,
    now: d.now,
    market: d.market,
  });
}

export function accountsOf(d: Desk): string[] {
  return d.control.ok ? d.control.data.arms.map((a) => a.account_ref) : [];
}
