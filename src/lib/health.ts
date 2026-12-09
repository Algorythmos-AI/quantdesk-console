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
