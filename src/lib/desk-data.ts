import "server-only";
import { readControlState, readDeliveries, readHealth, readSnapshot } from "./reads";
import type { ApiResult } from "./api";
import type { ControlState, Counted, HealthView, SnapshotRow } from "./types";

/** The engines the desk runs (plan section 2). Used only when the control state cannot say which are configured. */
export const KNOWN_ENGINES = ["gap_hunter", "options_clone"] as const;

export interface Desk {
  now: Date;
  control: ApiResult<ControlState>;
  engines: string[];
  snapshots: Record<string, ApiResult<Counted<SnapshotRow>>>;
  health: ApiResult<HealthView>;
}

export async function loadDesk(): Promise<Desk> {
  const [control, health] = await Promise.all([readControlState(), readHealth()]);
  const engines = control.ok ? Object.keys(control.data.kill.engines).sort() : [...KNOWN_ENGINES];
  const snaps = await Promise.all(engines.map((e) => readSnapshot(e)));
  const snapshots: Desk["snapshots"] = {};
  engines.forEach((e, i) => (snapshots[e] = snaps[i]!));
  return { now: new Date(), control, engines, snapshots, health };
}

/** Why a read failed, in words for a person, never a status code alone. */
export function failureWords(r: { ok: false; reason: string }): string {
  switch (r.reason) {
    case "not_found":
      return "The api has nothing for this yet.";
    case "scope":
      return "This key may not read it.";
    case "auth":
      return "The api refused the console's key.";
    case "no_key":
    case "no_url":
      return "The console is not configured to reach the api.";
    case "invalid":
      return "The api's answer did not fit its contract, so it is not shown.";
    default:
      return "The api could not be reached.";
  }
}

/**
 * The deliveries the owner may close, for the control bar: null when the list cannot be read or no snapshot carries
 * it (the dialog then takes a typed id); never an empty list standing in for "unknown".
 */
export async function deliveryList(): Promise<{ id: string; qty: number; kind: "exercise" | "assignment" | null; date: string; closed: boolean }[] | null> {
  const r = await readDeliveries();
  if (!r.ok || !r.data.sources.some((s) => s.reported)) return null;
  return r.data.deliveries.map((x) => ({ id: x.id, qty: x.qty, kind: x.kind, date: x.date, closed: x.closed }));
}
