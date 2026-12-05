/**
 * Execution's static limits, the ones that are not dollar figures, as the console states them on the Risk and Calendar
 * pages. Constants here, not read from the gateway: they mirror quantdesk-execution `src/quantdesk_execution/risk/limits.py`
 * (`Limits`, integration e5db120). When execution changes one, this file changes in the same release.
 */
export const EXEC_LIMITS = {
  equityFraction: 0.25,
  concentrationFraction: 0.5,
  maxQuoteAgeOptionS: 5,
  maxSpreadOptionPct: 15,
  collarOptionPct: 10,
  maxOrdersPerMinute: 30,
  heartbeatMaxS: 30,
  correlatedLossUsd: 50,
  /** Flat by the close minus this many minutes (intraday only). */
  flatBeforeCloseMin: 10,
  /** Expiry day, measured back from the session's close. */
  optionNoOpenBeforeCloseMin: 90,
  optionFlatBeforeCloseMin: 75,
  optionDneBeforeCloseMin: 65,
} as const;

/** "HH:MM" that many minutes before a close given as "HH:MM". */
export function beforeClose(close: string, minutes: number): string {
  const [h, m] = close.split(":").map(Number) as [number, number];
  const t = h * 60 + m - minutes;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
