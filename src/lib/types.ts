import type { Delivery, EngineState } from "@/gen/snapshot";
import type { MarketCalendar as Calendar } from "@/gen/calendar";
import type { OrderEvent } from "@/gen/order_event";
import type { Env } from "./env";

export type { Calendar, Delivery, EngineState, OrderEvent };

/** An order event as the pages draw from it: no broker id or status, no raw text, no account label. */
export type OrderFacts = Pick<OrderEvent, "event" | "seq" | "intent_id" | "engine" | "client_order_id" | "qty_filled" | "avg_price" | "reason_code" | "reason_codes" | "ts"> & {
  /**
   * A fill of a broker-made OTO stop leg (execution #47): no client order id of ours, the leg named by its broker id.
   * Only its own trade's stop (`stopLegOf`). Worked out on the server, so the broker id itself never reaches the browser.
   */
  stop_leg?: boolean;
};

type StopFields = Pick<OrderEvent, "event" | "intent_id" | "client_order_id" | "broker_order_id">;
const stopKey = (intent: string, broker: string) => `${intent} ${broker}`;

/**
 * The trades' own stops: execution's `protected` and `rerested` rows name the stop resting for a trade by the stop
 * order's broker id. Added to `into` (the stream relay keeps one set for its stream); held on the server only.
 */
export function ownStopsOf(events: Iterable<Pick<StopFields, "event" | "intent_id" | "broker_order_id">>, into: Set<string> = new Set()): Set<string> {
  for (const e of events) {
    if ((e.event === "protected" || e.event === "rerested") && typeof e.broker_order_id === "string" && e.broker_order_id !== "") into.add(stopKey(e.intent_id, e.broker_order_id));
  }
  return into;
}

/**
 * Whether an order event is a fill of its trade's broker-made OTO stop leg: a fill row with no client order id of
 * ours whose broker id is the stop that trade's protected row names (`own`, from `ownStopsOf`), as the api books it.
 * Any other null-cid fill is an orphan: not a stop leg, so its leg is drawn as unknown.
 */
export function stopLegOf(e: StopFields, own: ReadonlySet<string>): boolean {
  return (e.event === "fill" || e.event === "partial_fill") && e.client_order_id === null && typeof e.broker_order_id === "string" && e.broker_order_id !== "" && own.has(stopKey(e.intent_id, e.broker_order_id));
}

/** `GET /control/state` */
export interface KillFile {
  /** 1, 2 or 3 when a kill is in force; null when none. */
  state: number | null;
  /** True when the file could not be read: treated as in force (state 1). */
  unreadable: boolean;
}
/** One kill file by itself (`kill_files`), never the merge of root and engine: what a clear of it must name. */
export interface KillOnFile {
  state: number | null;
  /** Stands for that very file: the same level set again has another. "none": no file. null: it cannot be named. */
  id: string | null;
  unreadable: boolean;
  actor: string | null;
  reason_code: string | null;
  ts: string | null;
  /** No kill file here, and yet the kill line has one for every engine that no kill file holds. */
  otherwiseInForce?: boolean;
}
/** By where it applies: "root", or an engine. */
export type KillsOnFile = Record<string, KillOnFile>;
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
  /** Set when the newest arm/disarm row is a disarm: its control@1 reason code and time. */
  disarm?: { reason_code: string; ts: string } | null;
}
export interface ControlState {
  as_of: string;
  arms: ArmState[];
  kill: { root: KillFile; engines: Record<string, KillFile & { source: string | null }> };
  /** null or absent: the api does not serve it (an older one), or it could not be read. No clear is sent then. */
  killsOnFile?: KillsOnFile | null;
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
  /** The account-level figures of the snapshot this row came from; each null when execution did not send it. */
  account: { grossUsd: number | null; brokerPositionCount: number | null };
  /** The account's environment as the snapshot names it (snapshot@2's env, D-032); "unknown" for an @1 one. */
  env: Env;
}

/** `GET /deliveries`: the latest snapshot's deliveries by id, and per account whether the snapshot carried them. */
export interface DeliveriesView {
  deliveries: (Delivery & { account_ref: string })[];
  sources: { account_ref: string; as_of: string; stale: boolean; reported: boolean }[];
}

/** `GET /decisions?engine&day`: counts from the order events; candidates and signals are numbers once an engine sends them. */
export interface DecisionsView {
  day: string;
  intents: number;
  entries: number;
  accepted: number;
  filled: number;
  refused: number;
  refusedByCode: Record<string, number>;
  candidates: number | null;
  signals: number | null;
}

/** `GET /health` */
export type Status = "ok" | "degraded" | "down";
/** A service check's status: one of core's three words, or "unknown" for any other value the heartbeat sent (rule 7:
 * kept and counted as not OK, never dropped). */
export type CheckStatus = Status | "unknown";
export interface HealthCheck {
  name: string;
  status: CheckStatus;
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
  api: { status: Status; contracts_sha256: string; checks: { name: string; status: CheckStatus; code: string | null; observed_at: string }[] };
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

/**
 * A research report from `GET /tca`, `/drift`, `/attribution`, `/replay` or `/gates`, reduced to what the pages draw: one
 * row of figures per day (or per session). quantdesk-research's reports carry `days[]`; a gate report carries named
 * `metrics` for one session, shown here as a single day. Only numbers and short codes are kept.
 */
export interface ReportDay {
  day: string;
  values: Record<string, number | string | null>;
}
export interface Report {
  kind: string;
  engine: string | null;
  asOf: string;
  days: ReportDay[];
  /** Whole-report figures (a replay's summary), when it has any. */
  summary: Record<string, number | string | null>;
}

/** `GET /trades`: booked trades, newest close first, from order events. */
export interface BookedTrade {
  intentId: string;
  engine: string;
  r: number | null;
  realisedUsd: number;
  closedAt: string;
  /** The blotter's own columns. Each is null when the api's row does not carry it readably: drawn as a dash, never guessed. */
  /** The underlying's symbol, for the blotter's table only (owner decision, 22 Dec 2026): no chart is handed it (rule 9). */
  symbol: string | null;
  assetClass: "stock" | "option" | null;
  side: "buy" | "sell" | null;
  qty: number | null;
  /** Per unit (a share, or one contract's quoted price): `realisedUsd` already carries an option's hundred. */
  entryAvg: number | null;
  exitAvg: number | null;
}
export interface TradesView {
  trades: BookedTrade[];
  open: number;
  unpriced: number;
  /** Rows of the answer that could not be read as a trade: said wherever a total is drawn, never left out unseen. */
  skipped: number;
}

/** `GET /api/focus` and `GET /api/edition/{date}`. */
export interface Focus {
  session: string;
  asOf: string;
  items: { symbol: string; rank: number; bias: string }[];
}
export interface EditionTicker {
  symbol: string;
  close: number | null;
  atr14: number | null;
  expectedMoveDay: number | null;
  closeChip: string | null;
  levels: { name: string; price: number }[];
}
export interface EditionView {
  session: string;
  tickers: EditionTicker[];
}

/** A list read where unreadable rows are skipped and counted, never drawn (#727). */
export interface Counted<T> {
  rows: T[];
  skipped: number;
}
