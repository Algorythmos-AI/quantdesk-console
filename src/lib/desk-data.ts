import "server-only";
import { readControlState, readDeliveries, readHealth, readSnapshot } from "./reads";
import type { ApiResult } from "./api";
import { KNOWN_ENGINES } from "./engines";
import type { ControlState, Counted, HealthView, SnapshotRow } from "./types";

export { KNOWN_ENGINES };

export interface Desk {
  /** The console's clock when these reads were started. */
  startedAt: number;
  /** The console's clock when the snapshots were asked for: after the control state, which names the engines, was in. */
  snapshotsStartedAt: number;
  now: Date;
  control: ApiResult<ControlState>;
  engines: string[];
  snapshots: Record<string, ApiResult<Counted<SnapshotRow>>>;
  health: ApiResult<HealthView>;
}

export async function loadDesk(): Promise<Desk> {
  const startedAt = Date.now();
  const [control, health] = await Promise.all([readControlState(), readHealth()]);
  const engines = control.ok ? Object.keys(control.data.kill.engines).sort() : [...KNOWN_ENGINES];
  const snapshotsStartedAt = Date.now();
  const snaps = await Promise.all(engines.map((e) => readSnapshot(e)));
  const snapshots: Desk["snapshots"] = {};
  engines.forEach((e, i) => (snapshots[e] = snaps[i]!));
  return { startedAt, snapshotsStartedAt, now: new Date(), control, engines, snapshots, health };
}

export { failureWords } from "./failure-words";

/**
 * The deliveries the owner may close, for the control bar: null when the list cannot be read or no snapshot carries
 * it (the dialog then takes a typed id); never an empty list standing in for "unknown".
 */
export async function deliveryList(): Promise<{ id: string; qty: number; kind: "exercise" | "assignment" | null; date: string; closed: boolean }[] | null> {
  const r = await readDeliveries();
  if (!r.ok || !r.data.sources.some((s) => s.reported)) return null;
  return r.data.deliveries.map((x) => ({ id: x.id, qty: x.qty, kind: x.kind, date: x.date, closed: x.closed }));
}
