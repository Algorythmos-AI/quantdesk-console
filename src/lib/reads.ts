import "server-only";
import { cache } from "react";
import controlSchema from "@contracts/control.schema.json";
import { apiGet, type ApiResult } from "./api";
import { calendarKeepMs } from "./config";
import { findDenied } from "./denylist";
import { intentDay, nyDate } from "./ny";
import { stampNow } from "./stamp";
import { COMMITTED_READINESS, parseReadiness, type ReadinessDoc } from "./readiness";
import { isAccountRef, isCalendarDoc, isDelivery, isEditionDoc, isEngineState, isOrderEvent, snapshotEnv } from "./schemas";
import type { ArmRecord, AuditRow, Calendar, ControlState, Counted, DecisionsView, DeliveriesView, EditionView, Focus, HealthCheck, HealthView, TradesView, KillFile, OrderEvent, Report, SnapshotRow } from "./types";

// Typed reads of quantdesk-api. Each checks what came back against its shape and the data-class denylist; a response
// that does not fit is a failed read ("invalid"), which every page draws as unknown.
//
// Every `account_ref` is checked against core's `$defs/account_ref` pattern (`isAccountRef`) before a page can draw
// it: a label that holds a run of four digits or an account tail is not an account_ref. In a counted list (snapshots,
// audit rows) such a row is skipped and counted like any unreadable row; in a list drawn whole (the arms of the control
// state, the deliveries) it fails the read, since an arm left out could draw an armed account as not armed.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** An age in seconds: never below zero. A negative one would make whatever it is added to look younger than it is. */
const isAge = (v: unknown): v is number => isNum(v) && v >= 0;
const STATUSES = ["ok", "degraded", "down"];

function invalid(status: number): ApiResult<never> {
  return { ok: false, reason: "invalid", status, code: null };
}

/** `signal`: whoever asked has gone away, and the read is given up on. */
async function read<T>(path: string, query: Record<string, string | number | undefined> | undefined, parse: (b: unknown) => T | null, signal?: AbortSignal): Promise<ApiResult<T>> {
  const r = await apiGet(path, query, signal ? { signal } : {});
  if (!r.ok) return r;
  if (findDenied(r.data).length > 0) return invalid(r.status);
  const v = parse(r.data);
  return v === null ? invalid(r.status) : { ok: true, data: v, status: r.status };
}

function killFile(v: unknown): (KillFile & { source: string | null }) | null {
  if (!isObj(v) || typeof v.unreadable !== "boolean") return null;
  if (!(v.state === null || (isNum(v.state) && v.state >= 1 && v.state <= 3))) return null;
  return { state: v.state as number | null, unreadable: v.unreadable, source: isStr(v.source) ? v.source : null };
}

const isUsd = (v: unknown): v is number => isNum(v) && Number.isFinite(v) && v >= 0;

/** An arming record every panel may draw: each budget names its engine and a dollar figure, and every limit is a figure. */
function isArmRecord(v: unknown): v is ArmRecord {
  if (!isObj(v) || !isStr(v.expires_at) || !Array.isArray(v.budgets)) return false;
  if (!v.budgets.every((x) => isObj(x) && isStr(x.engine) && isUsd(x.usd))) return false;
  if (!isUsd(v.per_trade_max_loss_usd) || !isUsd(v.per_day_max_loss_usd) || !isUsd(v.per_week_max_loss_usd) || !isUsd(v.max_gross_usd)) return false;
  return isNum(v.max_positions) && Number.isInteger(v.max_positions) && v.max_positions >= 0;
}

// The api serves the newest arm *or disarm* row (api control.arm_state). After any disarm, the owner's or one execution
// sends on a latch, the record is control@1's disarm variant: it is read as "not armed, and why", never as invalid.
// The reason codes are control@1's own enum, read from the vendored contract: a code core adds is taken with it.
const DISARM_REASONS = new Set<string>(controlSchema.$defs.disarm.properties.reason_code.enum);
function isDisarmRecord(v: unknown): v is { type: "disarm"; account_ref: string; reason_code: string; ts: string } {
  return isObj(v) && v.type === "disarm" && isAccountRef(v.account_ref) && isStr(v.reason_code) && DISARM_REASONS.has(v.reason_code) && isStr(v.ts);
}

export function parseControlState(b: unknown): ControlState | null {
  if (!isObj(b) || !isStr(b.as_of) || !Array.isArray(b.arms) || !isObj(b.kill) || !isObj(b.audit_head)) return null;
  const root = killFile(b.kill.root);
  if (!root || !isObj(b.kill.engines)) return null;
  const engines: ControlState["kill"]["engines"] = {};
  for (const [name, f] of Object.entries(b.kill.engines)) {
    const k = killFile(f);
    if (!k) return null;
    engines[name] = k;
  }
  const arms: ControlState["arms"] = [];
  for (const a of b.arms) {
    if (!isObj(a) || !isAccountRef(a.account_ref) || typeof a.armed !== "boolean") return null;
    const seq = isNum(a.seq) ? a.seq : null;
    if (isDisarmRecord(a.record)) {
      // A disarm is the newest row: not armed. Armed with a disarm on top, or a disarm for another account, is not a
      // state we can draw.
      if (a.armed || a.record.account_ref !== a.account_ref) return null;
      arms.push({ account_ref: a.account_ref, armed: false, record: null, seq, disarm: { reason_code: a.record.reason_code, ts: a.record.ts } });
      continue;
    }
    // A record that is there must fit in full: one that does not makes the whole answer invalid (drawn as unknown).
    if (a.record !== null && a.record !== undefined && !isArmRecord(a.record)) return null;
    const rec = isArmRecord(a.record) ? a.record : null;
    if (a.armed && rec === null) return null; // armed with no record to show is not a state we can draw
    if (rec !== null && !isAccountRef(rec.account_ref)) return null; // the record's own copy of the label is checked too
    arms.push({ account_ref: a.account_ref, armed: a.armed, record: rec, seq, disarm: null });
  }
  const h = b.audit_head;
  if (!isNum(h.seq) || !isStr(h.hash)) return null;
  return { as_of: b.as_of, arms, kill: { root: { state: root.state, unreadable: root.unreadable }, engines }, audit_head: { seq: h.seq, hash: h.hash } };
}

/**
 * Asked once per draw, however many parts of the draw want it (React's per-request `cache`): the frame's armed and
 * kill line and the page's own panels share one read and so one answer.
 */
export const readControlState = cache(() => read("/control/state", undefined, parseControlState));

export function parseSnapshots(b: unknown): Counted<SnapshotRow> | null {
  if (!isObj(b) || !Array.isArray(b.snapshots)) return null;
  const rows: SnapshotRow[] = [];
  let skipped = 0;
  for (const s of b.snapshots) {
    if (isObj(s) && isAccountRef(s.account_ref) && isStr(s.engine) && isStr(s.as_of) && isAge(s.age_s) && typeof s.stale === "boolean" && isEngineState(s.state)) {
      const acct = isObj(s.account) ? s.account : {};
      const account = { grossUsd: isNum(acct.gross_usd) && acct.gross_usd >= 0 ? acct.gross_usd : null, brokerPositionCount: isNum(acct.broker_position_count) && Number.isInteger(acct.broker_position_count) && acct.broker_position_count >= 0 ? acct.broker_position_count : null };
      rows.push({ account_ref: s.account_ref, engine: s.engine, as_of: s.as_of, age_s: s.age_s, stale: s.stale, state: s.state, account, env: snapshotEnv(s) });
    } else skipped += 1;
  }
  return { rows, skipped };
}
const snapshotOnce = cache((engine: string) => read(`/snapshot/${encodeURIComponent(engine)}`, undefined, parseSnapshots));
/**
 * `GET /snapshot/{engine}`. Without a signal it is asked once per draw (React's per-request `cache`): the frame's
 * environment badge and the page's own panels share one read. A read with a signal (the live layer's) is its own.
 */
export const readSnapshot = (engine: string, signal?: AbortSignal) => (signal ? read(`/snapshot/${encodeURIComponent(engine)}`, undefined, parseSnapshots, signal) : snapshotOnce(engine));

/** `GET /deliveries`. One delivery that does not fit fails the whole read: a list to close from is not drawn in part. */
export function parseDeliveries(b: unknown): DeliveriesView | null {
  if (!isObj(b) || !Array.isArray(b.deliveries) || !Array.isArray(b.sources)) return null;
  const deliveries: DeliveriesView["deliveries"] = [];
  for (const d of b.deliveries) {
    if (!isObj(d) || !isAccountRef(d.account_ref)) return null;
    const { account_ref, ...rest } = d;
    if (!isDelivery(rest)) return null;
    deliveries.push({ ...rest, account_ref });
  }
  const sources: DeliveriesView["sources"] = [];
  for (const s of b.sources) {
    if (!isObj(s) || !isAccountRef(s.account_ref) || !isStr(s.as_of) || typeof s.stale !== "boolean" || typeof s.reported !== "boolean") return null;
    sources.push({ account_ref: s.account_ref, as_of: s.as_of, stale: s.stale, reported: s.reported });
  }
  return { deliveries, sources };
}
export const readDeliveries = () => read("/deliveries", undefined, parseDeliveries);

const count = (v: unknown): number | null => (isNum(v) && Number.isInteger(v) && v >= 0 ? v : null);

/** `GET /decisions?engine&day`. Candidates and signals stay null ("not in snapshot") while the api sends words for them. */
export function parseDecisions(b: unknown): DecisionsView | null {
  if (!isObj(b) || !isStr(b.day) || !isObj(b.refused_by_code)) return null;
  const n = [b.intents, b.entries, b.accepted, b.filled, b.refused].map(count);
  if (n.some((x) => x === null)) return null;
  const byCode: Record<string, number> = {};
  for (const [k, v] of Object.entries(b.refused_by_code)) {
    const c = count(v);
    if (!/^[A-Z0-9_]{2,32}$/.test(k) || c === null) return null;
    byCode[k] = c;
  }
  const [intents, entries, accepted, filled, refused] = n as number[];
  return { day: b.day, intents: intents!, entries: entries!, accepted: accepted!, filled: filled!, refused: refused!, refusedByCode: byCode, candidates: count(b.candidates), signals: count(b.signals) };
}
export const readDecisions = (engine: string, day: string) => read("/decisions", { day, engine }, parseDecisions);

/** `GET /calendar?from&to`: market-data's calendar through the api, as core's calendar@1. */
export const parseCalendar = (b: unknown): Calendar | null => (isCalendarDoc(b) ? b : null);

/**
 * One good calendar answer per range, kept for `calendarKeepMs` (60 s) and shared by every draw of every tab; a read
 * already under way is shared too. The strip and the desk read the calendar on every draw, and each read reaches the
 * broker's clock through market-data and execution's relay, whose budget (40 fresh reads a minute) market-data needs
 * for its own chain and asset reads: kept, the console asks about once a minute however many tabs are open.
 *
 * Only an answer that was read and fits is kept: the session hours are set days ahead, so an answer a minute old is
 * still the hours. A failed read is never kept: the next draw reads again, and until it answers the hours are not known.
 */
const calendarKept = new Map<string, { atMs: number; answer: Promise<ApiResult<Calendar>> }>();
const KEEP_AT_MOST = 16;

export function readCalendar(from: string, to: string, nowMs: number = Date.now()): Promise<ApiResult<Calendar>> {
  const keepMs = calendarKeepMs();
  if (keepMs <= 0) return read("/calendar", { from, to }, parseCalendar);
  const key = `${from}/${to}`;
  const kept = calendarKept.get(key);
  if (kept && nowMs - kept.atMs >= 0 && nowMs - kept.atMs < keepMs) return kept.answer;
  const entry = { atMs: nowMs, answer: read("/calendar", { from, to }, parseCalendar) };
  const forget = () => {
    if (calendarKept.get(key) === entry) calendarKept.delete(key);
  };
  entry.answer.then((r) => (r.ok ? undefined : forget()), forget);
  calendarKept.set(key, entry);
  if (calendarKept.size > KEEP_AT_MOST) {
    for (const [k, v] of calendarKept) if (nowMs - v.atMs >= keepMs || nowMs < v.atMs) calendarKept.delete(k);
  }
  return entry.answer;
}

/** Days after today the shared calendar read holds: enough to reach the next open over any holiday. */
export const CALENDAR_AHEAD_DAYS = 10;
/**
 * Today and the next ten days of the calendar, asked once per draw: the strip's market phase and the desk's "open now"
 * share it, so a page draw costs one calendar read. The days are taken from the draw's own time (`stampNow`).
 */
export const readCalendarAhead = cache(() => {
  const s = stampNow();
  return readCalendar(nyDate(s), nyDate(s + CALENDAR_AHEAD_DAYS * 86_400_000));
});

export function parseOrders(b: unknown): (Counted<OrderEvent & { id: number }> & { next_before_id: number | null }) | null {
  if (!isObj(b) || !Array.isArray(b.events)) return null;
  const rows: (OrderEvent & { id: number })[] = [];
  let skipped = 0;
  for (const e of b.events) {
    if (isObj(e) && isNum(e.id) && isOrderEvent(e.event)) rows.push({ ...e.event, id: e.id });
    else skipped += 1;
  }
  return { rows, skipped, next_before_id: isNum(b.next_before_id) ? b.next_before_id : null };
}
export const readOrders = (engine: string, limit = 200, beforeId?: number, signal?: AbortSignal) => read("/orders", { before_id: beforeId, engine, limit }, parseOrders, signal);

/** How many order events one request asks for (the api's own most), and how many requests one read of the list makes at most. */
export const ORDER_PAGE = 500;
export const ORDER_MAX_PAGES = 3;

type OrdersPage = NonNullable<ReturnType<typeof parseOrders>>;
export type OrdersList = Counted<OrderEvent & { id: number }> & { older: boolean };

/**
 * An engine's order events, newest first, read page by page (`next_before_id`) until the api has no more, until a
 * page reaches back before `since` (a New York day: nothing older is wanted), or until `maxPages` pages are read.
 * `older` is true when it stopped at that cap with events left unread: the list is then not whole, and whoever draws
 * from it says so. One page that fails fails the read: a list is not drawn from the pages that happened to answer.
 */
export async function pageOrders(
  page: (beforeId: number | undefined) => Promise<ApiResult<OrdersPage>>,
  opts: { pageSize: number; maxPages: number; since?: string; dayOf?: (e: OrderEvent) => string | null; wholePage?: boolean },
): Promise<ApiResult<OrdersList>> {
  const rows: OrdersList["rows"] = [];
  let skipped = 0;
  let before: number | undefined;
  for (let n = 0; n < opts.maxPages; n++) {
    const r = await page(before);
    if (!r.ok) return r;
    rows.push(...r.data.rows);
    skipped += r.data.skipped;
    const done = (older: boolean): ApiResult<OrdersList> => ({ ok: true, status: r.status, data: { rows, skipped, older } });
    const next = r.data.next_before_id;
    // A page that is not full is the last one; so is one that gives no place to go on from.
    if (r.data.rows.length + r.data.skipped < opts.pageSize || next === null) return done(false);
    // A cursor that does not move back would be read for ever: the answer is not the api's contract.
    if (before !== undefined && next >= before) return invalid(r.status);
    const { since, dayOf } = opts;
    const isBefore = (e: OrderEvent | undefined) => {
      const day = e && dayOf ? dayOf(e) : null;
      return since !== undefined && day !== null && day < since;
    };
    const { rows: got } = r.data;
    if (opts.wholePage ? got.length > 0 && got.every(isBefore) : isBefore(got.at(-1))) return done(false);
    before = next;
  }
  return { ok: true, status: 200, data: { rows, skipped, older: true } };
}

export const readOrdersAll = (engine: string, opts: { since?: string; signal?: AbortSignal } = {}) =>
  pageOrders((beforeId) => (opts.signal?.aborted ? Promise.resolve({ ok: false as const, reason: "unavailable" as const, status: null, code: null }) : readOrders(engine, ORDER_PAGE, beforeId, opts.signal)), { pageSize: ORDER_PAGE, maxPages: ORDER_MAX_PAGES, since: opts.since, dayOf: (e) => intentDay(e.intent_id) });

/**
 * An engine's order events back to the start of the New York day `day`, for the night of that day. The place to stop is
 * judged by when an event was written, not by its intent's day: a trade held since an earlier night still writes on this
 * one, and a page that ends on such a row has not reached back before `day`. Rows come in the order they arrived, so
 * one old row that came late does not end the reading either: every row of a page must be from before `day`.
 */
export const readOrdersBackTo = (engine: string, day: string) =>
  pageOrders((beforeId) => readOrders(engine, ORDER_PAGE, beforeId), {
    pageSize: ORDER_PAGE,
    maxPages: ORDER_MAX_PAGES,
    since: day,
    wholePage: true,
    dayOf: (e) => {
      const t = Date.parse(e.ts);
      return Number.isFinite(t) ? nyDate(t) : null;
    },
  });

/**
 * Every check entry a body sent, none dropped (rule 7). A status that is not a word core defines reads "unknown"; an
 * entry with no name (or not an object) is kept as "unnamed check N" with status "unknown", so it counts as not OK.
 */
function parseChecks(list: unknown[]): HealthCheck[] {
  let unnamed = 0;
  return list.map((c) => {
    if (!isObj(c) || !isStr(c.name) || c.name === "") {
      unnamed += 1;
      return { name: `unnamed_check_${unnamed}`, status: "unknown" as const, code: isObj(c) && isStr(c.code) ? c.code : null };
    }
    return { name: c.name, status: (STATUSES.includes(c.status as string) ? c.status : "unknown") as HealthCheck["status"], code: isStr(c.code) ? c.code : null };
  });
}

export function parseHealth(b: unknown): HealthView | null {
  if (!isObj(b) || !isStr(b.as_of) || !STATUSES.includes(b.status as string) || !isObj(b.api) || !Array.isArray(b.services)) return null;
  const api = b.api;
  if (!isStr(api.contracts_sha256) || !Array.isArray(api.checks) || !STATUSES.includes(api.status as string)) return null;
  const apiRaw: unknown[] = api.checks;
  const apiChecks = parseChecks(apiRaw).map((c, i) => {
    const raw = apiRaw[i];
    return { ...c, observed_at: isObj(raw) && isStr(raw.observed_at) ? raw.observed_at : "" };
  });
  const services: HealthView["services"] = [];
  for (const s of b.services) {
    if (!isObj(s) || !isStr(s.service) || !STATUSES.includes(s.status as string)) return null;
    // An age below zero is not an age, and the whole read is refused: "no age sent" is a different statement.
    if (isNum(s.age_s) && s.age_s < 0) return null;
    const checks = Array.isArray(s.checks) ? parseChecks(s.checks) : undefined;
    services.push({
      service: s.service,
      status: s.status as HealthView["status"],
      code: isStr(s.code) ? s.code : null,
      expected: s.expected === true,
      age_s: isNum(s.age_s) ? s.age_s : null,
      version: isStr(s.version) ? s.version : null,
      reported_at: isStr(s.reported_at) ? s.reported_at : undefined,
      checks,
    });
  }
  return {
    as_of: b.as_of,
    status: b.status as HealthView["status"],
    api: { status: api.status as HealthView["status"], contracts_sha256: api.contracts_sha256, checks: apiChecks },
    services,
  };
}
export const readHealth = () => read("/health", undefined, parseHealth);

export function parseAudit(b: unknown): (Counted<AuditRow> & { head: { seq: number; hash: string }; window_ok: boolean }) | null {
  if (!isObj(b) || !Array.isArray(b.rows) || !isObj(b.head) || !isNum(b.head.seq) || !isStr(b.head.hash) || typeof b.window_ok !== "boolean") return null;
  const rows: AuditRow[] = [];
  let skipped = 0;
  for (const r of b.rows) {
    // account_ref is optional on an audit row (absent or null for a root kill); one that is present must be an account_ref.
    const noRef = isObj(r) && (r.account_ref === undefined || r.account_ref === null);
    if (isObj(r) && isNum(r.seq) && isStr(r.ts) && isStr(r.actor) && isStr(r.action) && (noRef || isAccountRef(r.account_ref))) {
      rows.push({ seq: r.seq, ts: r.ts, actor: r.actor, action: r.action, account_ref: noRef ? null : (r.account_ref as string), scope: isStr(r.scope) ? r.scope : null, engine: isStr(r.engine) ? r.engine : null });
    } else skipped += 1;
  }
  return { rows, skipped, head: { seq: b.head.seq, hash: b.head.hash }, window_ok: b.window_ok };
}
export const readAudit = (limit = 50) => read("/audit", { limit }, parseAudit);

const flat = (o: Obj): Record<string, number | string | null> => {
  const out: Record<string, number | string | null> = {};
  for (const [k, v] of Object.entries(o)) {
    if (isNum(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v ? "yes" : "no";
    else if (isStr(v) && /^[a-z0-9_-]{1,32}$/.test(v)) out[k] = v;
    else if (v === null) out[k] = null;
    // objects and arrays (a transitions table, a list of codes) are not figures: left out
  }
  return out;
};

/** One report document, from the research report contract (`days[]`) or the api-local gate report (`metrics`). */
function oneReport(r: unknown): Report | null {
  if (!isObj(r)) return null;
  if (isStr(r.kind) && isObj(r.metrics) && Array.isArray(r.rows) && isStr(r.session) && isStr(r.as_of)) {
    return { kind: r.kind, engine: isStr(r.engine) ? r.engine : null, asOf: r.as_of, days: [{ day: r.session, values: flat(r.metrics) }], summary: {} };
  }
  if (isStr(r.kind) && Array.isArray(r.days) && isStr(r.generated_at)) {
    const days: Report["days"] = [];
    for (const d of r.days) {
      const day = isObj(d) ? (isStr(d.day) ? d.day : isStr(d.session) ? d.session : null) : null;
      if (isObj(d) && day) days.push({ day, values: flat(Object.fromEntries(Object.entries(d).filter(([k]) => k !== "day" && k !== "session"))) });
    }
    return { kind: r.kind, engine: isStr(r.engine) ? r.engine : null, asOf: r.generated_at, days, summary: isObj(r.replay) ? flat(r.replay) : {} };
  }
  return null;
}

export function parseReports(b: unknown): Counted<Report> | null {
  if (!isObj(b) || !Array.isArray(b.reports)) return null;
  const rows: Report[] = [];
  let skipped = 0;
  for (const r of b.reports) {
    const rep = oneReport(r);
    if (rep) rows.push(rep);
    else skipped += 1;
  }
  return { rows, skipped };
}
export type ReportKind = "tca" | "drift" | "attribution" | "replay" | "gates";
export const readReports = (kind: ReportKind, engine?: string) => read(`/${kind}`, { engine, limit: 30 }, parseReports);

/** `GET /trades?since=`: booked trades. The symbol is kept for the blotter's table; the charts' input (`tradesFromApi`) carries none. */
const TRADE_SYMBOL = /^[A-Z][A-Z0-9.]{0,9}$/;
export function parseTrades(b: unknown): TradesView | null {
  if (!isObj(b) || !Array.isArray(b.trades) || !isNum(b.open) || !isNum(b.unpriced)) return null;
  const trades: TradesView["trades"] = [];
  let skipped = 0;
  // A positive figure, or null: a blotter column that is missing or not a figure is a dash, and its trade is still counted.
  const pos = (v: unknown): number | null => (isNum(v) && v > 0 ? v : null);
  const code = (v: unknown): string | null => (isStr(v) && /^[A-Z0-9_]{2,32}$/.test(v) ? v : null);
  for (const t of b.trades) {
    // The dollar total is summed over these rows, so a row is kept, or counted as skipped, on these fields alone: a
    // blotter column that does not fit never takes a trade out of the total.
    if (isObj(t) && isStr(t.intent_id) && isStr(t.engine) && isNum(t.realised_usd) && isStr(t.closed_at) && Number.isFinite(Date.parse(t.closed_at)) && (t.r === null || isNum(t.r))) {
      trades.push({
        intentId: t.intent_id,
        engine: t.engine,
        r: t.r as number | null,
        realisedUsd: t.realised_usd,
        closedAt: t.closed_at,
        symbol: isStr(t.symbol) && TRADE_SYMBOL.test(t.symbol) ? t.symbol : null,
        assetClass: t.asset_class === "stock" || t.asset_class === "option" ? t.asset_class : null,
        side: t.side === "buy" || t.side === "sell" ? t.side : null,
        qty: pos(t.qty),
        entryAvg: pos(t.entry_avg),
        exitAvg: pos(t.exit_avg),
        endedBy: t.ended_by === "stop" || t.ended_by === "bot" || t.ended_by === "order_service" || t.ended_by === "mixed" ? t.ended_by : null,
        exitReason: code(t.exit_reason),
        entryReason: code(t.entry_reason),
        entrySeen: pos(t.entry_seen),
      });
    } else skipped += 1;
  }
  return { trades, open: b.open, unpriced: b.unpriced, unfilled: isNum(b.unfilled) && b.unfilled >= 0 ? b.unfilled : null, skipped };
}
/** `since` is whole days back, taken at the call: the api needs a time with a zone. */
/** The most trades one answer holds: one that long may have left older ones out. */
export const TRADES_LIMIT = 500;
export const readTrades = (daysBack: number) => read("/trades", { since: new Date(Date.now() - daysBack * 86_400_000).toISOString(), limit: TRADES_LIMIT }, parseTrades);

export function parseFocus(b: unknown): Focus | null {
  if (!isObj(b) || !isStr(b.session) || !isStr(b.as_of) || !Array.isArray(b.items)) return null;
  const items: Focus["items"] = [];
  for (const i of b.items) {
    if (isObj(i) && isStr(i.symbol) && /^[A-Z][A-Z0-9.]{0,9}$/.test(i.symbol) && isNum(i.rank) && isStr(i.bias) && /^[a-z0-9_ -]{1,32}$/.test(i.bias)) items.push({ symbol: i.symbol, rank: i.rank, bias: i.bias });
  }
  return { session: b.session, asOf: b.as_of, items: items.sort((a, c) => a.rank - c.rank) };
}
export const readFocus = () => read("/api/focus", undefined, parseFocus);

/** The options edition for a day, reduced to numbers and level names: no text the routine wrote is kept. */
export function parseEdition(b: unknown): EditionView | null {
  if (!isObj(b) || !isObj(b.edition) || !isStr(b.session) || !Array.isArray(b.edition.tickers)) return null;
  if (!isEditionDoc(b.edition)) return null;
  const n = (v: unknown): number | null => (isNum(v) ? v : null);
  const tickers = (b.edition.tickers as Obj[]).map((t) => ({
    symbol: t.symbol as string,
    close: isObj(t.last) ? n(t.last.close) : null,
    atr14: n(t.atr14),
    expectedMoveDay: isObj(t.expected_move) ? n(t.expected_move.day) : null,
    closeChip: isObj(t.close_strength) && isStr(t.close_strength.chip) ? t.close_strength.chip : null,
    levels: (Array.isArray(t.levels) ? (t.levels as Obj[]) : []).filter((l) => isStr(l.name) && isNum(l.price)).map((l) => ({ name: l.name as string, price: l.price as number })),
  }));
  return { session: b.session, tickers };
}
export const readEdition = (day: string) => read(`/api/edition/${encodeURIComponent(day)}`, { kind: "options" }, parseEdition);

/**
 * The api's own readiness (`GET /readyz`): 200 is ready, 503 is not ready, and anything else (the route missing, a
 * refused key, no answer) is unknown. Only the status is read: no body text is kept or drawn.
 */
export type Readiness = "ready" | "not_ready" | "unknown";
export async function readReadiness(): Promise<Readiness> {
  const r = await apiGet("/readyz");
  if (r.ok) return "ready";
  return r.status === 503 ? "not_ready" : "unknown";
}

/**
 * The live-readiness checklist: the api's `GET /readiness` when it serves one that fits, else the committed copy in
 * `src/data/readiness.json`. `source` says which, so the page can name it.
 *
 * The committed copy stands in only when the api itself says it holds no checklist: a 404 whose body carries the code
 * `NO_READINESS` (the api's answer until the owner's `readiness.json` is on the host). Any other 404 (a proxy, a wrong
 * route, another code) is a failed read with no document: it is drawn as unknown, never as the committed copy, since
 * a bare 404 does not say the api has nothing. A failure that is not a 404 (503, a refused key, a body that does not
 * fit) keeps the committed copy and names the failure, since the copy may then be older than what the api holds.
 */
export const NO_READINESS_CODE = "NO_READINESS";
export interface ReadinessRead {
  doc: ReadinessDoc | null;
  source: "api" | "committed";
  /** Why the api's copy was not used, when that was a failure and not "the api holds no checklist yet". */
  apiReason: string | null;
  /** The console's clock when the read answered: what the checklist's own date is measured against. */
  readAtMs: number;
}
export async function readReadinessDoc(): Promise<ReadinessRead> {
  const r = await read("/readiness", undefined, parseReadiness);
  const readAtMs = Date.now();
  if (r.ok) return { doc: r.data, source: "api", apiReason: null, readAtMs };
  if (r.reason === "not_found") {
    if (r.code === NO_READINESS_CODE) return { doc: COMMITTED_READINESS, source: "committed", apiReason: null, readAtMs };
    return { doc: null, source: "api", apiReason: r.reason, readAtMs };
  }
  return { doc: COMMITTED_READINESS, source: "committed", apiReason: r.reason, readAtMs };
}
