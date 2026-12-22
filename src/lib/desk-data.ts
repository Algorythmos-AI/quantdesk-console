import "server-only";
import { readCalendarAhead, readControlState, readDeliveries, readHealth, readSnapshot } from "./reads";
import { nyDate, nyTime } from "./ny";
import type { ApiResult } from "./api";
import { KNOWN_ENGINES } from "./engines";
import type { Calendar, ControlState, Counted, HealthView, SnapshotRow } from "./types";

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
  /** Whether the market is open at `now` by the session calendar; null when the calendar could not be read. */
  market: "open" | "closed" | null;
  /** Today's close by the session calendar, New York "HH:MM"; null when there is no session today or it is not known. */
  closesAt: string | null;
}

/**
 * Open or closed at `ms` by the calendar's row for that New York day. A day with no row, or a time that cannot be read,
 * is not known: null, never a guess.
 */
export function marketAt(cal: Calendar | null, ms: number): "open" | "closed" | null {
  if (!cal) return null;
  const row = cal.days.find((d) => d.date === nyDate(ms));
  if (!row) return null;
  // No session at all is closed; one time without the other is not a day that can be read.
  if (row.open === null && row.close === null) return "closed";
  if (row.open === null || row.close === null) return null;
  const open = Date.parse(row.open);
  const close = Date.parse(row.close);
  if (!Number.isFinite(open) || !Number.isFinite(close)) return null;
  return ms >= open && ms < close ? "open" : "closed";
}

/** The close of the New York day of `ms`, "HH:MM", from the calendar's own row for it; null when it does not say. */
export function closeOn(cal: Calendar | null, ms: number): string | null {
  const row = cal?.days.find((d) => d.date === nyDate(ms));
  if (!row?.close || !Number.isFinite(Date.parse(row.close))) return null;
  return nyTime(row.close).slice(0, 5);
}

export async function loadDesk(): Promise<Desk> {
  const startedAt = Date.now();
  const [control, health, calendar] = await Promise.all([readControlState(), readHealth(), readCalendarAhead()]);
  const engines = control.ok ? Object.keys(control.data.kill.engines).sort() : [...KNOWN_ENGINES];
  const snapshotsStartedAt = Date.now();
  const snaps = await Promise.all(engines.map((e) => readSnapshot(e)));
  const snapshots: Desk["snapshots"] = {};
  engines.forEach((e, i) => (snapshots[e] = snaps[i]!));
  const now = new Date();
  return { startedAt, snapshotsStartedAt, now, control, engines, snapshots, health, market: marketAt(calendar.ok ? calendar.data : null, now.getTime()), closesAt: closeOn(calendar.ok ? calendar.data : null, now.getTime()) };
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
