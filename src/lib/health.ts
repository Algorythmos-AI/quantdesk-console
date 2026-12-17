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
  for (const want of ["down", "degraded"] as const) {
    for (const c of checks) if (c.status === want) add(c.code ?? c.name);
  }
  if (s.status !== "ok") add(s.code);
  return out;
}

/** The api's own checks that are not ok, worst first (it sends no summary code). */
export function apiFailingCodes(api: { status: HealthService["status"]; checks: HealthCheck[] }): string[] {
  return failingCodes({ status: api.status, code: null, checks: api.checks });
}

/**
 * One check of a service as a page draws it: what the service sent for it, that it sent nothing, or that what it last
 * sent is not known to hold. A service whose own status is not ok (STALE, CONTRACT_MISMATCH, NEVER_REPORTED, a
 * heartbeat that says degraded or down) still carries the checks of its last heartbeat; the api keeps them, so an "ok"
 * among them is an old answer, or one from a service that is itself failing. Rule 7: each such check reads "Not known
 * (service ...)", with what it last said kept beside it (`last`) so a fault it named is not hidden, and none is OK.
 */
export type CheckReading =
  | { kind: "sent"; status: HealthCheck["status"]; code: string | null }
  | { kind: "unknown"; words: string; last: { status: HealthCheck["status"]; code: string | null } }
  | { kind: "missing" };

/** Why a service's checks are not known: its status and code ("down, STALE"), or null while the service is ok. */
export function serviceDoubt(svc: Pick<HealthService, "status" | "code">): string | null {
  if (svc.status === "ok") return null;
  return svc.code ? `${svc.status}, ${svc.code}` : svc.status;
}

export function checkReading(svc: Pick<HealthService, "status" | "code" | "checks">, name: string): CheckReading {
  const found = svc.checks?.find((x) => x.name === name);
  if (!found) return { kind: "missing" };
  const doubt = serviceDoubt(svc);
  if (doubt !== null) return { kind: "unknown", words: `Not known (service ${doubt})`, last: { status: found.status, code: found.code } };
  return { kind: "sent", status: found.status, code: found.code };
}

/**
 * How many of the wanted checks read OK, how many are not known because the service itself is not ok, and how many the
 * service did not send. Only a check sent by a service that is ok counts as OK.
 */
export function checksTally(svc: Pick<HealthService, "status" | "code" | "checks">, names: readonly string[]): { ok: number; unknown: number; missing: number; total: number } {
  const readings = names.map((n) => checkReading(svc, n));
  return {
    ok: readings.filter((r) => r.kind === "sent" && r.status === "ok").length,
    unknown: readings.filter((r) => r.kind === "unknown").length,
    missing: readings.filter((r) => r.kind === "missing").length,
    total: names.length,
  };
}
