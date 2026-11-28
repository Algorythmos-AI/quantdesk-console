// Ported from trading-lab-research@96b66c09 dashboard/src/lib/safety-tiles.ts (nyDate); changes: plus nyTime and the day inside an intent id.
const dateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

/** The New York calendar date of an instant, YYYY-MM-DD. */
export function nyDate(ms: number): string {
  return dateFmt.format(new Date(ms));
}

/** The New York wall time of an ISO instant, HH:MM:SS, or an em dash when it cannot be read. */
export function nyTime(iso: string): string {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? timeFmt.format(new Date(t)) : "—";
}

/** The session day inside an intent id (`qd-<engine>-YYYYMMDD-<hash>`), as YYYY-MM-DD, or null. */
export function intentDay(intentId: string): string | null {
  const m = /^qd-[a-z][a-z0-9_]{1,23}-(\d{4})(\d{2})(\d{2})-[0-9a-f]{16}$/.exec(intentId);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
