import "server-only";
import { apiGet, type ApiResult } from "./api";
import { findDenied } from "./denylist";
import { isEngineState, isOrderEvent } from "./schemas";
import type { AuditRow, ControlState, Counted, HealthCheck, HealthView, KillFile, OrderEvent, Report, SnapshotRow } from "./types";

// Typed reads of quantdesk-api. Each checks what came back against its shape and the data-class denylist; a response
// that does not fit is a failed read ("invalid"), which every page draws as unknown.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const STATUSES = ["ok", "degraded", "down"];

function invalid(status: number): ApiResult<never> {
  return { ok: false, reason: "invalid", status, code: null };
}

async function read<T>(path: string, query: Record<string, string | number | undefined> | undefined, parse: (b: unknown) => T | null): Promise<ApiResult<T>> {
  const r = await apiGet(path, query);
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
    if (!isObj(a) || !isStr(a.account_ref) || typeof a.armed !== "boolean") return null;
    const rec = isObj(a.record) && isStr(a.record.expires_at) && Array.isArray(a.record.budgets) ? (a.record as unknown as ControlState["arms"][number]["record"]) : null;
    if (a.armed && rec === null) return null; // armed with no record to show is not a state we can draw
    arms.push({ account_ref: a.account_ref, armed: a.armed, record: rec, seq: isNum(a.seq) ? a.seq : null });
  }
  const h = b.audit_head;
  if (!isNum(h.seq) || !isStr(h.hash)) return null;
  return { as_of: b.as_of, arms, kill: { root: { state: root.state, unreadable: root.unreadable }, engines }, audit_head: { seq: h.seq, hash: h.hash } };
}

export const readControlState = () => read("/control/state", undefined, parseControlState);

export function parseSnapshots(b: unknown): Counted<SnapshotRow> | null {
  if (!isObj(b) || !Array.isArray(b.snapshots)) return null;
  const rows: SnapshotRow[] = [];
  let skipped = 0;
  for (const s of b.snapshots) {
    if (isObj(s) && isStr(s.account_ref) && isStr(s.engine) && isStr(s.as_of) && isNum(s.age_s) && typeof s.stale === "boolean" && isEngineState(s.state)) {
      rows.push({ account_ref: s.account_ref, engine: s.engine, as_of: s.as_of, age_s: s.age_s, stale: s.stale, state: s.state });
    } else skipped += 1;
  }
  return { rows, skipped };
}
export const readSnapshot = (engine: string) => read(`/snapshot/${encodeURIComponent(engine)}`, undefined, parseSnapshots);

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
export const readOrders = (engine: string, limit = 200) => read("/orders", { engine, limit }, parseOrders);

export function parseHealth(b: unknown): HealthView | null {
  if (!isObj(b) || !isStr(b.as_of) || !STATUSES.includes(b.status as string) || !isObj(b.api) || !Array.isArray(b.services)) return null;
  const api = b.api;
  if (!isStr(api.contracts_sha256) || !Array.isArray(api.checks) || !STATUSES.includes(api.status as string)) return null;
  const apiChecks = api.checks.filter((c): c is Obj => isObj(c) && isStr(c.name) && STATUSES.includes(c.status as string));
  const services: HealthView["services"] = [];
  for (const s of b.services) {
    if (!isObj(s) || !isStr(s.service) || !STATUSES.includes(s.status as string)) return null;
    // A check that does not fit is left out, never read: a service with a bad entry still draws, without it.
    const checks = Array.isArray(s.checks)
      ? s.checks.filter((c): c is Obj => isObj(c) && isStr(c.name) && STATUSES.includes(c.status as string)).map((c) => ({ name: c.name as string, status: c.status as HealthCheck["status"], code: isStr(c.code) ? c.code : null }))
      : undefined;
    services.push({
      service: s.service,
      status: s.status as HealthCheck["status"],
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
    api: { status: api.status as HealthView["status"], contracts_sha256: api.contracts_sha256, checks: apiChecks.map((c) => ({ name: c.name as string, status: c.status as HealthCheck["status"], code: isStr(c.code) ? c.code : null, observed_at: isStr(c.observed_at) ? c.observed_at : "" })) },
    services,
  };
}
export const readHealth = () => read("/health", undefined, parseHealth);

export function parseAudit(b: unknown): (Counted<AuditRow> & { head: { seq: number; hash: string }; window_ok: boolean }) | null {
  if (!isObj(b) || !Array.isArray(b.rows) || !isObj(b.head) || !isNum(b.head.seq) || !isStr(b.head.hash) || typeof b.window_ok !== "boolean") return null;
  const rows: AuditRow[] = [];
  let skipped = 0;
  for (const r of b.rows) {
    if (isObj(r) && isNum(r.seq) && isStr(r.ts) && isStr(r.actor) && isStr(r.action)) {
      rows.push({ seq: r.seq, ts: r.ts, actor: r.actor, action: r.action, account_ref: isStr(r.account_ref) ? r.account_ref : null, scope: isStr(r.scope) ? r.scope : null, engine: isStr(r.engine) ? r.engine : null });
    } else skipped += 1;
  }
  return { rows, skipped, head: { seq: b.head.seq, hash: b.head.hash }, window_ok: b.window_ok };
}
export const readAudit = (limit = 50) => read("/audit", { limit }, parseAudit);

export function parseReports(b: unknown): Counted<Report> | null {
  if (!isObj(b) || !Array.isArray(b.reports)) return null;
  const rows: Report[] = [];
  let skipped = 0;
  for (const r of b.reports) {
    if (isObj(r) && isStr(r.kind) && isStr(r.run_id) && isStr(r.as_of) && isStr(r.session) && isObj(r.metrics) && Array.isArray(r.rows)) {
      const metrics: Report["metrics"] = {};
      for (const [k, v] of Object.entries(r.metrics)) metrics[k] = isNum(v) ? v : null;
      const rr: Report["rows"] = [];
      for (const row of r.rows) {
        if (isObj(row) && isStr(row.key) && isObj(row.values)) {
          const values: Report["rows"][number]["values"] = {};
          for (const [k, v] of Object.entries(row.values)) values[k] = isNum(v) || isStr(v) ? v : null;
          rr.push({ key: row.key, values });
        }
      }
      rows.push({ kind: r.kind, run_id: r.run_id, as_of: r.as_of, session: r.session, engine: isStr(r.engine) ? r.engine : null, metrics, rows: rr });
    } else skipped += 1;
  }
  return { rows, skipped };
}
export const readReports = (kind: "tca" | "drift", engine?: string) => read(`/${kind}`, { engine, limit: 30 }, parseReports);
