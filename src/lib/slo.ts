import type { EngineState } from "./types";

export type SloKey = keyof EngineState["slo"];
export interface SloRow {
  key: SloKey;
  label: string;
  unit: "ms" | "s";
  /** The plan's limit (section 3), or null where the plan states none: the number is shown without a verdict. */
  limit: (engine: string) => number | null;
}

/**
 * Pass or fail only against what the plan states (section 3, "Monitoring and SLOs"): data freshness under 2 s (quotes of
 * stocks at most 2 s, options at most 5 s, section 4), and decision-to-order latency under 1 s. Journal lag and the
 * heartbeat have no stated limit here, so they show their number alone.
 */
export const SLO_ROWS: SloRow[] = [
  { key: "order_ack_p95_ms", label: "Order acknowledged, p95", unit: "ms", limit: () => 1000 },
  { key: "quote_age_ms", label: "Quote age", unit: "ms", limit: (e) => (e.startsWith("options") ? 5000 : 2000) },
  { key: "journal_lag_ms", label: "Journal lag", unit: "ms", limit: () => null },
  { key: "heartbeat_age_s", label: "Engine heartbeat age", unit: "s", limit: () => null },
];

export function sloVerdict(row: SloRow, value: number | null, engine: string): { ok: boolean; limit: number } | null {
  const limit = row.limit(engine);
  if (limit === null) return null;
  return { ok: value !== null && value <= limit, limit };
}
