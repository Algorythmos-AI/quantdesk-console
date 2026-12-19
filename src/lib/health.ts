import type { HealthCheck, HealthService } from "./types";

/**
 * Every code a service reports as not ok, worst first: its own checks that are down, then those that are degraded, then
 * the service's summary code if no check carries it. The summary code alone names only one check (market-data sends the
 * first that is not ok), so a second fault such as TAPE_ROWS_DROPPED behind CALENDAR_UNREACHABLE would be hidden.
 */
export function failingCodes(s: Pick<HealthService, "status" | "code" | "checks">): string[] {
  const out: string[] = [];
  const add = (c: string | null | undefined) => {
    if (c && !out.includes(c)) out.push(c);
  };
  const checks = s.checks ?? [];
  for (const want of ["down", "unknown", "degraded"] as const) {
    for (const c of checks) if (c.status === want) add(c.code ?? c.name);
  }
  if (s.status !== "ok") add(s.code);
  return out;
}

/** The api's own checks that are not ok, worst first (it sends no summary code). */
export function apiFailingCodes(api: { status: HealthService["status"]; checks: HealthCheck[] }): string[] {
  return failingCodes({ status: api.status, code: null, checks: api.checks });
}

type Shown = HealthCheck["status"];
const RANK: Record<Shown, number> = { down: 3, unknown: 2, degraded: 1, ok: 0 };
const worse = (a: Shown, b: Shown): Shown => (RANK[b] > RANK[a] ? b : a);

/**
 * An app's word as every badge shows it: the worst of its own status and each check it sent. A service or api that
 * says ok while one of its checks is degraded, down or of a status the console cannot read (or has no name) is never
 * shown OK (rule 7); the reason line names that check (`failingCodes`).
 */
export function shownStatus(x: { status: HealthService["status"]; checks?: { status: Shown }[] | undefined }): Shown {
  return (x.checks ?? []).reduce<Shown>((w, c) => worse(w, c.status), x.status);
}

/** The api's word as a page shows it: `shownStatus` of the api and its own checks. */
export function apiShownStatus(api: { status: HealthService["status"]; checks: { status: Shown }[] }): Shown {
  return shownStatus(api);
}

/** The desk's overall word: the worst of the api's top-level status, the api as shown, and every app as shown. */
export function overallShownStatus(h: { status: HealthService["status"]; api: { status: HealthService["status"]; checks: { status: Shown }[] }; services: { status: HealthService["status"]; checks?: { status: Shown }[] | undefined }[] }): Shown {
  return h.services.reduce<Shown>((w, s) => worse(w, shownStatus(s)), worse(h.status, apiShownStatus(h.api)));
}

/**
 * One check of a service as a page draws it: what the service sent for it, that it sent nothing, or that what it last
 * sent is not known to hold. The api (quantdesk-api health.py) gives a service its heartbeat's own status, so a current
 * heartbeat that says degraded or down is a current answer and each of its checks is drawn as sent: a failing check
 * stays red, and the others still count OK. Only when there is no current heartbeat does the api override the status
 * and keep the last checks: STALE (heard too long ago), CONTRACT_MISMATCH (a different contract bundle), and
 * NEVER_REPORTED (no checks at all). Rule 7: each such check reads "Not known (service ...)", with what it last said
 * kept beside it (`last`), and none is OK.
 */
export type CheckReading =
  | { kind: "sent"; status: HealthCheck["status"]; code: string | null }
  | { kind: "unknown"; words: string; last: { status: HealthCheck["status"]; code: string | null } }
  | { kind: "missing" };

/** The codes with which the api says it holds no current heartbeat of a service (health.py `aggregate`). */
export const NO_CURRENT_HEARTBEAT = ["STALE", "CONTRACT_MISMATCH", "NEVER_REPORTED"] as const;

/**
 * Why a service's checks are not known: its status and code ("down, STALE"), or null while its heartbeat is current
 * (whatever that heartbeat says of itself).
 */
export function serviceDoubt(svc: Pick<HealthService, "status" | "code">): string | null {
  if (svc.status === "ok" || svc.code === null || !(NO_CURRENT_HEARTBEAT as readonly string[]).includes(svc.code)) return null;
  return `${svc.status}, ${svc.code}`;
}

/** Worst first: a check name sent more than once reads as its worst entry, never the first (rule 7). */
const WORST: Record<HealthCheck["status"], number> = { down: 3, unknown: 2, degraded: 1, ok: 0 };

export function checkReading(svc: Pick<HealthService, "status" | "code" | "checks">, name: string): CheckReading {
  const found = (svc.checks ?? []).filter((x) => x.name === name).reduce<HealthCheck | undefined>((w, x) => (w === undefined || WORST[x.status] > WORST[w.status] ? x : w), undefined);
  if (!found) return { kind: "missing" };
  const doubt = serviceDoubt(svc);
  if (doubt !== null) return { kind: "unknown", words: `Not known (service ${doubt})`, last: { status: found.status, code: found.code } };
  return { kind: "sent", status: found.status, code: found.code };
}

/**
 * Every check Host counts for a service: the ones it names, in its order, then every other check the heartbeat sent,
 * in the order sent. A check Host has no line for is still a check of the service (rule 7): a failing one must count
 * against it and be seen, or the count reads "8 of 8" while the service is degraded.
 */
function counted(svc: Pick<HealthService, "checks">, named: readonly string[]): string[] {
  const out = [...named];
  for (const c of svc.checks ?? []) if (!out.includes(c.name)) out.push(c.name);
  return out;
}

/**
 * How many of a service's checks read OK, how many are not known because the api holds no current heartbeat, and how
 * many named ones the service did not send. Every check the heartbeat sent is counted, named or not. Only a check of a
 * current heartbeat counts as OK.
 */
export function checksTally(svc: Pick<HealthService, "status" | "code" | "checks">, named: readonly string[]): { ok: number; unknown: number; missing: number; total: number } {
  const readings = counted(svc, named).map((n) => checkReading(svc, n));
  return {
    ok: readings.filter((r) => r.kind === "sent" && r.status === "ok").length,
    unknown: readings.filter((r) => r.kind === "unknown").length,
    missing: readings.filter((r) => r.kind === "missing").length,
    total: readings.length,
  };
}

/** The checks a heartbeat sent that Host has no line for and that do not read OK: each is drawn by its own name. */
export function unlistedChecks(svc: Pick<HealthService, "status" | "code" | "checks">, named: readonly string[]): { name: string; reading: CheckReading }[] {
  return counted(svc, named)
    .slice(named.length)
    .map((name) => ({ name, reading: checkReading(svc, name) }))
    .filter(({ reading }) => !(reading.kind === "sent" && reading.status === "ok"));
}

/** All clear only when every counted check reads OK and the service's own status is ok: never green on a guess. */
export function allClear(svc: Pick<HealthService, "status" | "code" | "checks">, named: readonly string[]): boolean {
  const t = checksTally(svc, named);
  return svc.status === "ok" && t.ok === t.total;
}
