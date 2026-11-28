import type { EngineState } from "@/gen/snapshot";
import type { OrderEvent } from "@/gen/order_event";

export type { EngineState, OrderEvent };

/** `GET /control/state` */
export interface KillFile {
  /** 1, 2 or 3 when a kill is in force; null when none. */
  state: number | null;
  /** True when the file could not be read: treated as in force (state 1). */
  unreadable: boolean;
}
export interface ArmRecord {
  account_ref: string;
  budgets: { engine: string; usd: number }[];
  per_trade_max_loss_usd: number;
  per_day_max_loss_usd: number;
  per_week_max_loss_usd: number;
  max_positions: number;
  max_gross_usd: number;
  issued_at: string;
  expires_at: string;
}
export interface ArmState {
  account_ref: string;
  armed: boolean;
  record: ArmRecord | null;
  seq: number | null;
}
export interface ControlState {
  as_of: string;
  arms: ArmState[];
  kill: { root: KillFile; engines: Record<string, KillFile & { source: string | null }> };
  audit_head: { seq: number; hash: string };
}

/** `GET /snapshot/{engine}` */
export interface SnapshotRow {
  account_ref: string;
  engine: string;
  as_of: string;
  age_s: number;
  stale: boolean;
  state: EngineState;
}

/** `GET /health` */
export type Status = "ok" | "degraded" | "down";
export interface HealthCheck {
  name: string;
  status: Status;
  code: string | null;
}
export interface HealthService {
  service: string;
  status: Status;
  code: string | null;
  expected: boolean;
  age_s: number | null;
  version: string | null;
  reported_at?: string;
  checks?: HealthCheck[];
}
export interface HealthView {
  as_of: string;
  status: Status;
  api: { status: Status; contracts_sha256: string; checks: { name: string; status: Status; code: string | null; observed_at: string }[] };
  services: HealthService[];
}

/** `GET /audit` */
export interface AuditRow {
  seq: number;
  ts: string;
  actor: string;
  action: string;
  account_ref: string | null;
  scope: string | null;
  engine: string | null;
}

/** `GET /tca`, `GET /drift`: the api's research report (api-local contract `quantdesk/research_report@1`). */
export interface ReportRow {
  key: string;
  values: Record<string, number | string | null>;
}
export interface Report {
  kind: string;
  run_id: string;
  as_of: string;
  session: string;
  engine: string | null;
  metrics: Record<string, number | null>;
  rows: ReportRow[];
}

/** A list read where unreadable rows are skipped and counted, never drawn (#727). */
export interface Counted<T> {
  rows: T[];
  skipped: number;
}
