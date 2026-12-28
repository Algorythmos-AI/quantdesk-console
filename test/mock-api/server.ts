// A local stand-in for quantdesk-api, started by the test runner (never shipped). It behaves like the real api where
// the console depends on it: reads must carry a valid signature over `GET path?query` (core's headers, +-300 s), every
// failure is the same 401, control routes refuse any machine header, arm needs the step-up code, and a kill answers
// with the audit entry (or null). Scenarios are switched with POST /__scenario.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { ACCOUNT, buildFixtures, engineState, ENGINES, intentId, iso, nyDay8, orderEvent, todayMs, type Fixtures } from "../fixtures/data.ts";
import { autoAnswer } from "./auto.ts";
import { nyInstant } from "../../src/lib/ny.ts";
import committedReadiness from "../../src/data/readiness.json" with { type: "json" };

const port = Number(process.env.MOCK_API_PORT ?? 8100);
const keyFile = process.env.MOCK_KEY_FILE ?? "";
const KEY_ID = "console";
const STEP_UP = "246810";
const HANG_MS = 6500;
const SLOW_MS = 1200;
/** An age no real service sends: the browser test that makes one pane throw looks for its fraction (test/e2e/ages.spec.ts). */
const FAULT_AGE_S = 7.03125;
const READS = new Set(["snapshot", "orders", "positions", "audit", "tca", "drift", "attribution", "replay", "gates", "trades", "health", "sse", "control", "focus", "edition", "readiness", "calendar", "deliveries", "decisions"]);
const READ_OF: Record<string, string> = { "/control/state": "control", "/orders": "orders", "/positions": "positions", "/audit": "audit", "/tca": "tca", "/drift": "drift", "/attribution": "attribution", "/replay": "replay", "/gates": "gates", "/trades": "trades", "/api/focus": "focus", "/health": "health", "/sse": "sse", "/readiness": "readiness", "/calendar": "calendar", "/deliveries": "deliveries", "/decisions": "decisions" };

let key = "";
try {
  key = readFileSync(keyFile, "utf8").trim();
} catch {
  console.error("mock api: no key file");
  process.exit(1);
}

type Scenario = "default" | "down" | "stale" | "latched" | "unprotected" | "few_trades" | "scorecard" | "kill_unaudited" | "bad_rows" | "flag_no_stop_id" | "no_edition" | "first_live" | "options_trade" | "readiness_api" | "aging" | "old_mark" | "control_old" | "bad_budget" | "hang" | "slow" | "pane_fault" | "many_orders" | "overnight" | "held" | "mixed_protection" | "two_accounts" | "other_account_only" | "bad_account_row" | "no_readable_row" | "huge_limits" | "zero_budget" | "zero_caps" | "stale_service" | "reconcile_down" | "tape_headroom_low" | "no_tape_headroom" | "calendar_stale" | "unlisted_failing" | "status_only_degraded" | "unknown_status_check" | "duplicate_check" | "unnamed_checks" | "no_events_today" | "env_paper" | "env_v1" | "env_paper_late" | "env_mismatch" | "oto_stop_fill" | "refusal_codes" | "closed_today" | "one_engine_funded" | "disarmed_held" | "disarmed_holding" | "disarm_not_taken_up" | "disarmed_control_old" | "trades_unlisted" | "trades_priced" | "night_story" | "expiry_half_day" | "expiry_no_calendar" | "unprotected_killed" | "delivered" | "partly_protected" | "snapshots_down" | "trades_skipped" | "over_limit_unread" | "armed_snapshots_down";
let scenario: Scenario = "default";
let fx: Fixtures = buildFixtures(Date.now());
let auditSeq = 1;
/**
 * The `auto` object of the control state (the standing yes for automatic arming), as a test set it or as a grant or a
 * withdrawal left it. Undefined: the answer carries none, as an api without the routes answers.
 */
let auto: Record<string, unknown> | undefined;
const sseClients = new Set<ServerResponse>();
/**
 * The stream's cursor, as the api counts it: the last order event id and the last snapshot id. An order event's id is
 * its place in the api's journal, so the events the stream carries are numbered above every event the fixtures hold.
 */
const FIRST_STREAM_ORDER = 6000;
const cursor = { o: FIRST_STREAM_ORDER, s: 0 };
/** The frames written to the stream, oldest first, so a test can have one sent again. */
const frames: string[] = [];
/** While true the stream writes nothing at all, not even its first line or a keep-alive: open, and dead. */
let quiet = false;
/** A text no real document holds: the browser test looks for it in everything the console sends the browser. */
const STREAM_MARK = "e2e-stream-mark-7c1e";

/** A whole snapshot document, as execution posts it and the api's stream carries it. */
function snapshotDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Date.now();
  return { schema: "quantdesk/snapshot@2", env: "live", as_of: iso(now), account_ref: ACCOUNT, armed: true, arm_expires_at: iso(now + 3_600_000), kill_state: 0, engines: ENGINES.map((e) => engineState(e)), ...over };
}

/**
 * Writes one event to every open stream, framed as the api frames it (sse.py: id, event, one data line of sorted
 * JSON). `kind` picks a real-shaped event or one the console must not pass on.
 */
function emit(kind: string): number {
  const now = Date.now();
  const order = (over: Record<string, unknown> = {}) => orderEvent("options_clone", now, 9000 + cursor.o, 0x99, { broker_order_id: `b-${STREAM_MARK}`, ...over });
  let event = "snapshot";
  let data: unknown;
  if (kind === "order") [event, data] = ["order", order()];
  else if (kind === "denied") [event, data] = ["order", order({ headlines: [STREAM_MARK] })];
  else if (kind === "denied_raw") [event, data] = ["order", order({ raw: JSON.stringify({ subject: STREAM_MARK }) })];
  else if (kind === "bad_ref") [event, data] = ["snapshot", snapshotDoc({ account_ref: "live-98765" })];
  else if (kind === "unknown_type") [event, data] = [STREAM_MARK, { note: STREAM_MARK }];
  else if (kind === "not_json") [event, data] = ["order", STREAM_MARK];
  else data = snapshotDoc();
  if (event === "order") cursor.o += 1;
  else cursor.s += 1;
  const text = typeof data === "string" ? data : JSON.stringify(data);
  write(`id: o${cursor.o};s${cursor.s}\nevent: ${event}\ndata: ${text}\n\n`);
  return sseClients.size;
}

function write(frame: string): void {
  frames.push(frame);
  if (!quiet) for (const c of sseClients) c.write(frame);
}

/**
 * Order events as the api journals them and its stream carries them: each is added to the list the api serves, under
 * the id the stream's cursor gives it. `unsent`: journalled, but never written to the stream (an event the stream
 * missed). The broker id carries the mark, as everything does that the console must keep to itself.
 */
function emitOrders(engine: string, kind: string, n: number, unsent: boolean): void {
  for (let i = 0; i < n; i++) {
    const now = Date.now();
    cursor.o += 1;
    const fill = kind === "fill" ? { broker_status: "filled", qty_filled: 1, avg_price: 2.5 } : {};
    const event = orderEvent(engine, now, 9000 + cursor.o, 0x99, { event: kind, broker_order_id: `b-${STREAM_MARK}`, ...fill });
    fx.orders.unshift({ id: cursor.o, event });
    const frame = `id: o${cursor.o};s${cursor.s}\nevent: order\ndata: ${JSON.stringify(event)}\n\n`;
    if (unsent) continue;
    write(frame);
  }
}

const log: { method: string; path: string; headers: Record<string, string>; body: string }[] = [];

function reset(): void {
  scenario = "default";
  fx = buildFixtures(Date.now());
  auditSeq = 1;
  auto = undefined;
  log.length = 0;
  cursor.o = FIRST_STREAM_ORDER;
  cursor.s = 0;
  frames.length = 0;
  quiet = false;
}

/** As the api does: a disarm, a kill or a kill clear ends a standing yes, and `ended_by` names the first that did. */
function endYes(action: string, reason: unknown): void {
  if (auto?.granted !== true) return;
  const ts = iso(Date.now());
  auto = autoAnswer({}, { reported_at: ts, ended_by: { action, reason: typeof reason === "string" ? reason : "OWNER", ts } });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
const unauthorized = (res: ServerResponse) => send(res, 401, { error: "UNAUTHORIZED", codes: ["UNAUTHORIZED"] });

function verified(req: IncomingMessage): boolean {
  const h = req.headers;
  const kid = String(h["x-qd-key-id"] ?? "");
  const ts = String(h["x-qd-timestamp"] ?? "");
  const sig = String(h["x-qd-signature"] ?? "");
  if (kid !== KEY_ID || !/^\d{1,12}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const want = "sha256=" + createHmac("sha256", key).update(`${ts}.GET ${req.url}`).digest("hex");
  const a = Buffer.from(want);
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => resolve(s));
  });
}

/** D-032: the owner's own paper account, as its snapshots and the control state name it. */
const PAPER_ACCOUNT = "paper-main";
const PAPER_SCENARIOS: ReadonlySet<Scenario> = new Set(["env_paper", "env_paper_late", "env_mismatch", "disarmed_held"]);
const ENV_SCENARIOS: ReadonlySet<Scenario> = new Set([...PAPER_SCENARIOS, "env_v1"]);

function view(): Fixtures {
  const f: Fixtures = structuredClone(fx);
  const now = Date.now();
  for (const [e, v] of Object.entries(f.snapshots)) {
    const row = (v as { snapshots: Record<string, unknown>[] }).snapshots[0]!;
    // "aging": a snapshot three seconds short of its 30 s limit and not flagged stale, the same on every read, so
    // only the browser's own count can take it past the limit.
    const age = scenario === "stale" || scenario === "env_paper_late" ? 200 : scenario === "aging" ? 72 : 3;
    row.as_of = iso(now - age * 1000);
    row.age_s = age;
    row.stale = scenario === "stale" || scenario === "env_paper_late";
    // D-032: the api serves a snapshot@2's env beside the row and none for an old execution's @1.
    if (PAPER_SCENARIOS.has(scenario)) Object.assign(row, { env: "paper", account_ref: PAPER_ACCOUNT });
    if (scenario === "env_v1") delete row.env;
    const st = row.state as Record<string, unknown>;
    if (scenario === "latched" && e === "gap_hunter") st.latches = ["DAY_LOSS"];
    // "one_engine_funded": the arming funds the options clone only. Execution's row is "armed and this engine has a
    // budget" (gateway `engine_state`), so the gap hunter's row says not armed with a budget of zero.
    if (scenario === "one_engine_funded" && e === "gap_hunter") Object.assign(st, { armed: false, budget_usd: 0, used_usd: 0, left_usd: 0 });
    // "zero_budget": every engine armed with an explicit budget of US$0, which the arm form and the schema accept.
    if (scenario === "zero_budget") Object.assign(st, { budget_usd: 0, used_usd: 0, left_usd: 0 });
    // "disarmed_held": a desk that has never been armed. No arming record, so no budget; nothing held or working; and
    // execution sends every service level empty. The clone's hold is set below, with "held".
    if (scenario === "disarmed_held") Object.assign(st, { budget_usd: 0, used_usd: 0, left_usd: 0, positions: [], working_orders: [], slo: { order_ack_p95_ms: null, journal_lag_ms: null, quote_age_ms: null, heartbeat_age_s: e === "options_clone" ? null : 1 } });
    if (scenario === "flag_no_stop_id" && e === "gap_hunter") {
      (st.positions as Record<string, unknown>[])[0]!.stop_order_ids = [];
      st.working_orders = [];
    }
    // "mixed_protection": one position with no protection at all and one flagged protected with no stop id.
    if (scenario === "mixed_protection" && e === "gap_hunter") {
      const ps = st.positions as Record<string, unknown>[];
      const first = ps[0]!;
      ps.push({ ...first, symbol: "BBB", protected_at_broker: true, stop_order_ids: [] });
      first.protected_at_broker = false;
      first.stop_order_ids = [];
      st.working_orders = [];
    }
    // "other_account_only": gap_hunter reports a row for another account and none for the armed one (live-main).
    if (scenario === "other_account_only" && e === "gap_hunter") row.account_ref = "live-second";
    // "two_accounts": a second account's row for gap_hunter, holding a position with no protection at the broker.
    if (scenario === "two_accounts" && e === "gap_hunter") {
      const second = structuredClone(row);
      second.account_ref = "live-second";
      const ss = second.state as Record<string, unknown>;
      const p = (ss.positions as Record<string, unknown>[])[0]!;
      p.protected_at_broker = false;
      p.stop_order_ids = [];
      ss.working_orders = [];
      (v as { snapshots: Record<string, unknown>[] }).snapshots.push(second);
    }
    // "partly_protected": a stop rests at the broker for less than the quantity held, so execution says not protected.
    if (scenario === "partly_protected" && e === "gap_hunter") (st.positions as Record<string, unknown>[])[0]!.protected_at_broker = false;
    // "delivered": every engine flat, and 100 shares of an exercise in the account, which belong to no engine.
    if (scenario === "delivered") Object.assign(st, { used_usd: 0, left_usd: st.budget_usd, positions: [], working_orders: [] });
    if ((scenario === "unprotected" || scenario === "unprotected_killed") && e === "gap_hunter") {
      const p = (st.positions as Record<string, unknown>[])[0]!;
      p.protected_at_broker = false;
      p.stop_order_ids = [];
      st.working_orders = [];
    }
  }
  // "control_old": a control document two minutes old, as a cache or a stalled api would hand over.
  (f.control as { as_of: string }).as_of = iso(scenario === "control_old" || scenario === "disarmed_control_old" ? now - 120_000 : now);
  if (scenario === "pane_fault") {
    // One service is degraded and its last report carries the marked age: only the health pane draws that figure.
    const svc = (f.health as { status: string; services: Record<string, unknown>[] }).services.find((x) => x.service === "market-data") ?? (f.health as { services: Record<string, unknown>[] }).services[0]!;
    svc.status = "degraded";
    svc.age_s = FAULT_AGE_S;
    (f.health as { status: string }).status = "degraded";
  }
  if (scenario === "stale_service") {
    // What the api sends for a service heard from too long ago (quantdesk-api health.py): down, STALE, its age, and the
    // checks of its last heartbeat kept as they were, all ok. None of them may read OK (rule 7).
    const h = f.health as { status: string; services: Record<string, unknown>[] };
    h.status = "down";
    for (const svc of h.services) Object.assign(svc, { status: "down", code: "STALE", age_s: 900 });
  }
  if (scenario === "reconcile_down") {
    // A current heartbeat (age 4 s) in which execution reports its reconcile down: the service's status is its own, so
    // the fault is current and is drawn as Down, and its other checks still read OK.
    const h = f.health as { status: string; services: { service: string; checks: { name: string; status: string; code: string | null }[] }[] & Record<string, unknown>[] };
    h.status = "down";
    const ex = h.services.find((x) => x.service === "execution")!;
    Object.assign(ex, { status: "down", code: "UNKNOWN_POSITION" });
    ex.checks = ex.checks.map((c) => (c.name === "reconcile" ? { ...c, status: "down", code: "UNKNOWN_POSITION" } : c));
  }
  if (scenario === "calendar_stale") {
    // quantdesk-execution #45: today's calendar fetch failed and yesterday's is kept (calendar_fresh, CALENDAR_STALE),
    // and the kept one does not cover today either (calendar, CALENDAR_NOT_COVERED). The api's summary code names only
    // the first; both checks are in the heartbeat and both must be named.
    const h = f.health as { status: string; services: { service: string; checks: { name: string; status: string; code: string | null }[] }[] & Record<string, unknown>[] };
    h.status = "degraded";
    const ex = h.services.find((x) => x.service === "execution")!;
    Object.assign(ex, { status: "degraded", code: "CALENDAR_NOT_COVERED" });
    ex.checks = ex.checks.map((c) =>
      c.name === "calendar" ? { ...c, status: "degraded", code: "CALENDAR_NOT_COVERED" } : c.name === "calendar_fresh" ? { ...c, status: "degraded", code: "CALENDAR_STALE" } : c,
    );
  }
  if (scenario === "tape_headroom_low" || scenario === "no_tape_headroom") {
    // quantdesk-market-data #56: the tape's buffer reached half its bound, so a current heartbeat sends `tape_headroom`
    // degraded TAPE_HEADROOM_LOW; or a heartbeat from before #56, which does not send the check at all.
    const h = f.health as { status: string; services: { service: string; checks: { name: string; status: string; code: string | null }[] }[] & Record<string, unknown>[] };
    const md = h.services.find((x) => x.service === "market-data")!;
    if (scenario === "no_tape_headroom") md.checks = md.checks.filter((c) => c.name !== "tape_headroom");
    else {
      h.status = "degraded";
      Object.assign(md, { status: "degraded", code: "TAPE_HEADROOM_LOW" });
      md.checks = md.checks.map((c) => (c.name === "tape_headroom" ? { ...c, status: "degraded", code: "TAPE_HEADROOM_LOW" } : c));
    }
  }
  if (scenario === "unlisted_failing" || scenario === "status_only_degraded") {
    // Host named only some checks, so a failing one it did not name was invisible and the meter read "8 of 8" in
    // green: execution's pager (PAGE_LOST, entries off; now named) and market-data's route_* (a data route answering
    // 403, sent only while it lasts, so never named: it shows by its own name).
    // "status_only_degraded": a service that says it is degraded while every check it sent reads ok.
    const h = f.health as { status: string; services: { service: string; checks: { name: string; status: string; code: string | null }[] }[] & Record<string, unknown>[] };
    h.status = "degraded";
    const ex = h.services.find((x) => x.service === "execution")!;
    const md = h.services.find((x) => x.service === "market-data")!;
    if (scenario === "unlisted_failing") {
      Object.assign(ex, { status: "degraded", code: "PAGE_LOST" });
      ex.checks = ex.checks.map((c) => (c.name === "pager" ? { ...c, status: "degraded", code: "PAGE_LOST" } : c));
      Object.assign(md, { status: "degraded", code: "DATA_ROUTE_FORBIDDEN_403" });
      md.checks = [...md.checks, { name: "route_bars", status: "degraded", code: "DATA_ROUTE_FORBIDDEN_403" }];
    } else Object.assign(md, { status: "degraded", code: null });
  }
  if (scenario === "unknown_status_check" || scenario === "duplicate_check") {
    // A check whose status is a word the console does not know (never dropped: "Unknown status"), and a check name
    // sent twice in one heartbeat, ok first and failing second (the worst is shown, not the first).
    const h = f.health as { status: string; services: { service: string; checks: { name: string; status: string; code: string | null }[] }[] & Record<string, unknown>[] };
    h.status = "degraded";
    const ex = h.services.find((x) => x.service === "execution")!;
    Object.assign(ex, { status: "degraded", code: "PAGE_LOST" });
    if (scenario === "unknown_status_check") ex.checks = ex.checks.map((c) => (c.name === "pager" ? { ...c, status: "stale", code: "PAGE_LOST" } : c));
    else ex.checks = [...ex.checks, { name: "pager", status: "degraded", code: "PAGE_LOST" }];
  }
  if (scenario === "no_events_today") {
    // Older sessions only, none today (each morning before the first intent): the empty state says when the last
    // order event arrived. Deterministic: not tied to the minute after New York midnight.
    const now = Date.now();
    f.orders = (f.orders as { id: number; event: { ts: string } }[]).filter((o) => Date.parse(o.event.ts) < now - 6 * 3_600_000);
  }
  if (scenario === "unnamed_checks") {
    // A heartbeat check entry with no name, and an api check whose status is a word the console does not know: both
    // are kept as Unknown status (never dropped, never OK).
    const h = f.health as { api: { checks: Record<string, unknown>[] }; services: { service: string; checks: Record<string, unknown>[] }[] };
    h.services.find((x) => x.service === "execution")!.checks.push({ status: "ok", code: null });
    h.api.checks.push({ name: "pager", status: "stale", code: "PAGE_LOST", observed_at: new Date().toISOString() });
  }
  // "bad_budget": an arming record whose budgets list holds something that is not a budget. The control read refuses
  // the whole document, and the pages draw the control state as unknown.
  // "huge_limits": every dollar limit at the largest figure the control schema allows.
  // "zero_caps": the arming record allows no position and no gross exposure (both valid), with positions still held.
  // The env scenarios start disarmed, so the arm dialog can be walked through to its send.
  if (ENV_SCENARIOS.has(scenario)) {
    (f.control as { arms: unknown[] }).arms = [{ account_ref: PAPER_SCENARIOS.has(scenario) ? PAPER_ACCOUNT : ACCOUNT, armed: false, record: null, seq: null }];
  }
  if (scenario === "zero_caps") Object.assign((f.control as { arms: { record: Record<string, unknown> }[] }).arms[0]!.record, { max_positions: 0, max_gross_usd: 0 });
  if (scenario === "huge_limits") Object.assign((f.control as { arms: { record: Record<string, unknown> }[] }).arms[0]!.record, { per_trade_max_loss_usd: 100_000_000, per_day_max_loss_usd: 100_000_000, per_week_max_loss_usd: 100_000_000, max_gross_usd: 100_000_000 });
  if (scenario === "one_engine_funded") ((f.control as { arms: { record: { budgets: unknown[] } }[] }).arms[0]!.record.budgets = [{ engine: "options_clone", usd: 70 }]);
  if (scenario === "bad_budget") ((f.control as { arms: { record: { budgets: unknown[] } }[] }).arms[0]!.record.budgets = [null]);
  // The api reads each engine's kill as the merge of the root file and its own (core's KillFiles.read: the larger state,
  // source "root", "engine" or "root+engine"); and execution's snapshots report the kill that is in force.
  const k = (f.control as { kill: { root: { state: number | null }; engines: Record<string, { state: number | null; source: string | null }> } }).kill;
  // "unprotected_killed": the owner's root kill 1 is set while a position has no stop at the broker.
  if (scenario === "unprotected_killed") k.root.state = 1;
  for (const [e, own] of Object.entries(k.engines)) {
    const r = k.root.state;
    const merged = Math.max(r ?? 0, own.state ?? 0) || null;
    own.source = merged === null ? null : r !== null && own.state !== null ? "root+engine" : r !== null ? "root" : "engine";
    own.state = merged;
    const row = (f.snapshots[e] as { snapshots: { state: Record<string, unknown> }[] }).snapshots[0];
    if (row) {
      row.state.kill_state = merged ?? 0;
      // Execution follows the arming it reads. In "one_engine_funded" it does so as the gateway does: armed and this
      // engine has a budget, so the engine the arming leaves out stays not armed.
      row.state.armed = (f.control as { arms: { armed: boolean }[] }).arms[0]!.armed && !(scenario === "one_engine_funded" && e === "gap_hunter");
    }
  }
  // The arming window has ended: the api still serves its record, and says not armed. "disarmed_holding": execution's row
  // then has no budget, and the dollars of the trade still open (gateway `engine_state`: left is budget less used).
  // "disarm_not_taken_up": execution's row still says armed. "disarmed_control_old": the control document is old too.
  if (scenario === "disarmed_holding" || scenario === "snapshots_down" || scenario === "disarm_not_taken_up" || scenario === "disarmed_control_old") {
    const arm = (f.control as { arms: { armed: boolean; record: { expires_at: string } }[] }).arms[0]!;
    arm.armed = false;
    arm.record.expires_at = iso(now - 60_000);
    if (scenario !== "disarm_not_taken_up")
      for (const e of ENGINES) {
        const used = scenario === "disarmed_holding" && e === "gap_hunter" ? 10.5 : 0;
        Object.assign((f.snapshots[e] as { snapshots: { state: Record<string, unknown> }[] }).snapshots[0]!.state, { armed: false, budget_usd: 0, used_usd: used, left_usd: -used });
      }
  }
  // The trades list with one row that does not fit the contract: it is counted as skipped, never dropped in silence.
  if (scenario === "trades_skipped") Object.assign(f.trades as object, { trades: [{ broken: true }], open: 0, unpriced: 0 });
  // Every closed trade priced and none open: the only state in which Home gives a dollar figure.
  if (scenario === "trades_priced") Object.assign(f.trades as object, { open: 0, unpriced: 0 });
  if (scenario === "trades_unlisted") Object.assign(f.trades as object, { trades: [], open: 0, unpriced: 1 });
  // "held": execution's own hold on the clone, with no kill file. The clone is parked, so it has never sent a
  // heartbeat, and execution reports kill state 1 for it by itself. Set after the kill mirroring above, which would
  // otherwise put the snapshot back to the control state's 0.
  if (scenario === "held" || scenario === "disarmed_held") {
    const st = (f.snapshots.options_clone as { snapshots: { state: { kill_state: number; slo: { heartbeat_age_s: number | null } } }[] }).snapshots[0]!.state;
    st.kill_state = 1;
    st.slo.heartbeat_age_s = null;
  }
  if (scenario === "few_trades") (f.trades as { trades: unknown[] }).trades = (f.trades as { trades: unknown[] }).trades.slice(0, 1);
  if (scenario === "scorecard") {
    // Enough closed trades of one trader to start judging it: 32, eight a day, 12 won and 20 lost, US$46.00 made in all.
    const at = (i: number) => now - Math.floor(i / 8) * 86_400_000 - (i % 8) * 60_000;
    const rows = Array.from({ length: 32 }, (_, i) => {
      const usd = [18, -9, -9.5, 21, -8, 16.5, -10, -7.5][i % 8]!;
      return { intent_id: intentId("options_clone", at(i), 0x80 + i), engine: "options_clone", asset_class: "option", symbol: "SPY", side: "buy", qty: 1, entry_avg: 0.8, exit_avg: Math.round((0.8 + usd / 100) * 100) / 100, realised_usd: usd, max_loss_usd: 20, r: Math.round((usd / 20) * 1e4) / 1e4, closed_at: iso(at(i)), ...(i % 8 === 7 ? { ended_by: null, exit_reason: null, entry_seen: null, entry_reason: null } : { ended_by: usd > 0 ? "bot" : "stop", exit_reason: usd > 0 ? "EXIT_INVENTED" : null, entry_seen: 0.79, entry_reason: i % 8 < 4 ? "ENTRY_INVENTED" : "ENTRY_MADE_UP" }) };
    });
    Object.assign(f.trades as object, { trades: rows, open: 0, unpriced: 0, unfilled: 3 });
  }
  if (scenario === "closed_today") {
    // Two trades closed this session: an option that lost more than the day limit of the arming record (US$15), and a
    // stock that made a little. One more row has no dollars, so it cannot be read; one trade is open, none unpriced.
    const now2 = Date.now();
    const made = (n: number, minutesBack: number, o: Record<string, unknown>) => ({ intent_id: intentId("options_clone", now2, 0x60 + n), engine: "options_clone", max_loss_usd: 20, closed_at: iso(todayMs(now2, minutesBack * 60_000)), ...o });
    const t = f.trades as { trades: unknown[]; open: number; unpriced: number };
    t.trades = [
      made(2, 30, { engine: "gap_hunter", asset_class: "stock", symbol: "AAA", side: "buy", qty: 3, entry_avg: 10.5, exit_avg: 11.25, realised_usd: 2.25, max_loss_usd: 1.5, r: 1.5 }),
      made(1, 40, { asset_class: "option", symbol: "SPY", side: "buy", qty: 1, entry_avg: 0.75, exit_avg: 0.55, realised_usd: -20, r: -1 }),
      made(3, 45, { asset_class: "option", symbol: "SPY", side: "buy", qty: 1, entry_avg: 0.8, exit_avg: 0.9, realised_usd: null, r: null }),
      ...t.trades,
    ];
    t.open = 1;
    t.unpriced = 0;
  }
  if (scenario === "night_story") {
    // The last finished session of the clone, whatever day the tests run: two trades, one buy that got nothing, and three
    // refusals, one of them a fault. The other trader sent nothing.
    const now2 = Date.now();
    const weekday = (d: string) => ![0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
    const today = nyDay8(now2).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    let day = today;
    while (!weekday(day) || (day === today && now2 < nyInstant(day, 16, 0))) day = new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    let seq = 0;
    const events: Record<string, unknown>[] = [];
    const ev = (n: number, hh: number, mm: number, o: Record<string, unknown>) => {
      const id = intentId("options_clone", nyInstant(day, 12, 0), n);
      const leg = typeof o.leg === "string" ? `${id}-${o.leg}` : null;
      const { leg: _, ...rest } = o;
      events.push(orderEvent("options_clone", nyInstant(day, hh, mm) + seq * 1000, 7000 + seq++, n, { intent_id: id, client_order_id: leg, ...rest }));
      return id;
    };
    const buy = (n: number, hh: number, mm: number, price: number) => {
      ev(n, hh, mm, { event: "intent_received" });
      ev(n, hh, mm, { event: "sent", leg: "e1", broker_order_id: `b-n${n}` });
      ev(n, hh, mm, { event: "fill", leg: "e1", broker_order_id: `b-n${n}`, broker_status: "filled", qty_filled: 1, avg_price: price });
      return ev(n, hh, mm, { event: "protected", leg: "p1", broker_order_id: `b-s${n}` });
    };
    const won = buy(0xa1, 10, 5, 0.8);
    ev(0xa2, 10, 40, { event: "rejected", reason_code: "SPREAD_TOO_WIDE" });
    const lost = buy(0xa3, 11, 15, 0.75);
    ev(0xa4, 12, 30, { event: "sent", leg: "e1", broker_order_id: "b-na4" });
    ev(0xa4, 12, 45, { event: "cancel_confirmed", leg: "e1", broker_order_id: "b-na4", broker_status: "canceled" });
    ev(0xa5, 13, 20, { event: "rejected", reason_code: "SPREAD_TOO_WIDE" });
    ev(0xa6, 14, 10, { event: "rejected", reason_code: "ACCOUNT_UNREADABLE" });
    f.orders = events.map((event, i) => ({ id: i + 1, event })).reverse();
    const row = (intent_id: string, entry: number, usd: number, hh: number, o: Record<string, unknown>) => ({ intent_id, engine: "options_clone", asset_class: "option", symbol: "SPY", side: "buy", qty: 1, entry_avg: entry, exit_avg: Math.round((entry + usd / 100) * 100) / 100, realised_usd: usd, max_loss_usd: 20, r: usd / 20, closed_at: iso(nyInstant(day, hh, 50)), entry_seen: entry, ...o });
    Object.assign(f.trades as object, { trades: [row(lost, 0.75, -20, 11, { ended_by: "stop", exit_reason: null, entry_reason: "ENTRY_MADE_UP" }), row(won, 0.8, 18, 10, { ended_by: "bot", exit_reason: "EXIT_INVENTED", entry_reason: "ENTRY_INVENTED" })], open: 0, unpriced: 0, unfilled: 1 });
  }
  if (scenario === "no_edition") f.focus = { ...f.focus, session: "2020-01-02" };
  if (scenario === "options_trade" || scenario === "expiry_half_day" || scenario === "expiry_no_calendar" || scenario === "old_mark" || scenario === "overnight" || scenario === "oto_stop_fill" || scenario === "refusal_codes") {
    // One contract held, expiring today, with its stop resting; an earlier entry refused as too dear to size.
    // "overnight": the same contract, entered two days ago, with more than a page of events since (below).
    const now2 = Date.now();
    const at = scenario === "overnight" ? now2 - 2 * 86_400_000 : todayMs(now2, 30 * 60_000);
    const id = intentId("options_clone", at, 0x77);
    const occ = `SPY${nyDay8(now2).slice(2)}C00600000`;
    const st = (f.snapshots.options_clone as { snapshots: { state: Record<string, unknown> }[] }).snapshots[0]!.state;
    st.positions = [{ asset_class: "option", symbol: "SPY", occ, qty: 1, avg_price: 1.1, protected_at_broker: true, stop_order_ids: ["b-ostop"], mark_price: 1.4, mark_at: iso(now2 - (scenario === "old_mark" ? 300_000 : 4000)) }];
    st.entries_off_codes = ["ENTITLEMENT_LOST"];
    st.working_orders = [{ client_order_id: `${id}-p1`, broker_order_id: "b-ostop", kind: "protect", side: "sell", type: "stop", qty: 1, limit_price: null, stop_price: 0.8, broker_status: "new" }];
    const ev = (seq: number, o: Record<string, unknown>) => orderEvent("options_clone", at + seq * 1000, 900 + seq, 0x77, { intent_id: id, ...o });
    const add = [
      ev(1, { event: "intent_received", client_order_id: null }),
      ev(2, { event: "rejected", client_order_id: `${id}-e1`, reason_code: "SIZE_ZERO" }),
      ev(3, { event: "sent", client_order_id: `${id}-e2`, broker_order_id: "b-oe" }),
      ev(4, { event: "fill", client_order_id: `${id}-e2`, broker_order_id: "b-oe", broker_status: "filled", qty_filled: 1, avg_price: 1.1 }),
      ev(5, { event: "protected", client_order_id: `${id}-p1`, broker_order_id: "b-ostop" }),
    ];
    // Execution #47: the broker-made OTO stop leg filled. Its rows carry no client order id of ours, the leg's broker
    // id, and the broker's order in raw (here with a mark the browser test looks for and must never find).
    if (scenario === "oto_stop_fill") {
      const raw = JSON.stringify({ id: "b-ostop", symbol: "SPY", status: "filled", filled_at: `${STREAM_MARK}-raw` });
      add.push(ev(6, { event: "partial_fill", client_order_id: null, broker_order_id: "b-ostop", broker_status: "partially_filled", qty_filled: 1, avg_price: 0.8, raw }));
      add.push(ev(7, { event: "fill", client_order_id: null, broker_order_id: "b-ostop", broker_status: "filled", qty_filled: 1, avg_price: 0.8, raw }));
    }
    // Core 0.4.0: a refusal with every code execution journalled; the second is a fault in the desk.
    if (scenario === "refusal_codes") add[1] = ev(2, { event: "rejected", client_order_id: `${id}-e1`, reason_code: "DISARMED_LATCH", reason_codes: ["DISARMED_LATCH", "LATCH_UNREADABLE"] });
    f.orders.unshift(...add.reverse().map((event, i) => ({ id: 5000 - i, event })));
    if (scenario === "overnight") {
      // Newest first: three events of today, then 550 of yesterday, then the entry above. So the first page of 500
      // reaches back before today and does not reach the entry fill; the second page does.
      const late = [0, 1, 2].map((i) => ({ id: -1, event: orderEvent("options_clone", todayMs(now2, (i + 1) * 60_000), 30_000 - i, 0x78, {}) }));
      const filler = Array.from({ length: 550 }, (_, i) => ({ id: -1, event: orderEvent("options_clone", now2 - 86_400_000 - i * 1000, 20_000 - i, 0x79, {}) }));
      f.orders.unshift(...late, ...filler);
      f.orders.forEach((o, i) => (o.id = f.orders.length - i));
    }
  }
  if (scenario === "first_live") {
    // What production looked like on the day of the audit: the clone alone in control, not armed, nothing sent yet.
    const c = f.control as { arms: Record<string, unknown>[]; kill: { engines: Record<string, unknown> } };
    c.arms = [{ account_ref: "live-main", armed: false, record: null, seq: null }];
    c.kill.engines = { options_clone: { state: null, unreadable: false, source: null } };
    f.snapshots = {};
    f.orders = [];
    const h = f.health as { status: string; services: Record<string, unknown>[] };
    h.status = "down";
    h.services = [
      { service: "execution", status: "down", code: "NEVER_REPORTED", expected: true, age_s: null, version: null },
      {
        ...h.services[1]!,
        status: "degraded",
        code: "CALENDAR_UNREACHABLE",
        // 2026-12-09: the tape dropped rows behind the down calendar, and Today named only the calendar.
        checks: ((h.services[1]!.checks as { name: string }[]) ?? []).map((c) =>
          c.name === "calendar" ? { ...c, status: "degraded", code: "CALENDAR_UNREACHABLE" } : c.name === "tape" ? { ...c, status: "degraded", code: "TAPE_ROWS_DROPPED" } : c,
        ),
      },
    ];
    for (const k of Object.keys(f.reports) as (keyof Fixtures["reports"])[]) f.reports[k] = [];
    (f.trades as { trades: unknown[]; open: number; unpriced: number }).trades = [];
    (f.trades as { open: number }).open = 0;
    (f.trades as { unpriced: number }).unpriced = 0;
    (f.audit as { rows: unknown[] }).rows = [];
  }
  if (scenario === "many_orders") {
    // Four sessions' worth of old events for one engine, more than the console reads in one go (three pages of 500).
    const at = now - 20 * 86_400_000;
    for (let i = 0; i < 1700; i++) f.orders.push({ id: -1, event: orderEvent("gap_hunter", at - Math.floor(i / 500) * 86_400_000, 20_000 - i, 0x55, {}) });
    f.orders.forEach((o, i) => (o.id = f.orders.length - i));
  }
  // "bad_account_row": gap_hunter's read carries a second account row that cannot be read.
  // The broker's own count, as execution sends it on every row of an account: each instrument held once, whichever engine
  // holds it, and the shares an exercise left in the account, which no engine lists.
  const all = Object.values(f.snapshots).flatMap((v) => (v as { snapshots: { account_ref: string; account: Record<string, unknown>; state: { positions: { occ: string | null; symbol: string }[] } }[] }).snapshots);
  for (const row of all) {
    const listed = new Set(all.filter((r) => r.account_ref === row.account_ref).flatMap((r) => r.state.positions.map((p) => p.occ ?? p.symbol)));
    // "over_limit_unread": the account holds more than its limit of 2, and one engine's read fails (below).
    const extra = scenario === "delivered" ? 1 : scenario === "over_limit_unread" ? 2 : 0;
    row.account = { gross_usd: scenario === "delivered" ? 60_000 : listed.size + extra === 0 ? 0 : row.account.gross_usd, broker_position_count: listed.size + extra };
  }
  if (scenario === "bad_account_row") (f.snapshots.gap_hunter as { snapshots: unknown[] }).snapshots.push({ engine: "gap_hunter", broken: true });
  // "no_readable_row": every row of gap_hunter's read is one that cannot be read.
  if (scenario === "no_readable_row") (f.snapshots.gap_hunter as { snapshots: unknown[] }).snapshots = [{ engine: "gap_hunter", broken: true }];
  if (scenario === "bad_rows") {
    f.orders.unshift({ id: 999, event: { schema: "quantdesk/order_event@1", event: "nonsense" } });
    (f.snapshots.options_clone as { snapshots: unknown[] }).snapshots.push({ engine: "options_clone", broken: true });
  }
  return f;
}

async function control(req: IncomingMessage, res: ServerResponse, action: string): Promise<void> {
  const body = await readBody(req);
  const h = req.headers;
  log.push({ method: "POST", path: req.url ?? "", headers: Object.fromEntries(Object.entries(h).map(([k, v]) => [k, String(v)])), body });
  if (h["x-qd-key-id"] || h["x-qd-timestamp"] || h["x-qd-signature"]) return send(res, 403, { error: "MACHINE_KEY_REFUSED", codes: ["MACHINE_KEY_REFUSED"] });
  if (!h["cf-access-jwt-assertion"]) return unauthorized(res);
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
  }
  const ctl = fx.control as { arms: Record<string, unknown>[]; kill: { root: Record<string, unknown>; engines: Record<string, Record<string, unknown>> }; audit_head: Record<string, unknown> };
  const entry = (): { seq: number; hash: string } | null => {
    auditSeq += 1;
    ctl.audit_head = { seq: auditSeq, hash: auditSeq.toString(16).padStart(64, "0") };
    return scenario === "kill_unaudited" && action === "kill" ? null : { seq: auditSeq, hash: String(ctl.audit_head.hash) };
  };
  if (action === "arm") {
    const code = String(h["x-qd-step-up"] ?? "");
    if (!code) return send(res, 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_MISSING"] });
    if (code !== STEP_UP) return send(res, 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] });
    const arm = ctl.arms[0]!;
    // As the api does: an arming whose dialog showed another environment than api.json's is an audited refusal.
    if (scenario === "env_mismatch") return send(res, 422, { error: "ARM_REFUSED", codes: ["ENV_MISMATCH"] });
    if (arm.armed && !ENV_SCENARIOS.has(scenario)) return send(res, 422, { error: "ARM_REFUSED", codes: ["ALREADY_ARMED"] });
    // The end is counted on this server's clock, four hours on, not taken from the request: the browser tests arm with
    // the browser's clock held at a New York morning (fixtures.ts `newYorkMorning`), because the form refuses an arming
    // that would end after 16:30 New York, so the request's own end may be hours behind the clock the console draws by.
    const record = { schema: "quantdesk/control@1", type: "arm", issued_at: iso(Date.now()), actor: "owner", ...doc, expires_at: iso(Date.now() + 4 * 3_600_000), env: PAPER_SCENARIOS.has(scenario) ? "paper" : "live" };
    arm.armed = true;
    arm.record = record;
    return send(res, 200, { record, audit: entry() });
  }
  if (action === "disarm") {
    // As the api does (control.arm_state): the newest arm/disarm row's record is served, so after a disarm it is the
    // disarm record, not the old arm.
    const record = { schema: "quantdesk/control@1", type: "disarm", account_ref: doc.account_ref, reason_code: "OWNER", actor: "owner", ts: iso(Date.now()) };
    ctl.arms[0]!.armed = false;
    ctl.arms[0]!.record = record;
    endYes("disarm", "OWNER");
    return send(res, 200, { record, audit: entry() });
  }
  if (action === "kill") {
    const target = doc.scope === "engine" ? ctl.kill.engines[String(doc.engine)] : ctl.kill.root;
    if (!target) return send(res, 422, { error: "UNKNOWN_ENGINE", codes: ["UNKNOWN_ENGINE"] });
    target.state = doc.state;
    endYes("kill", doc.reason_code);
    emit("snapshot");
    return send(res, 200, { record: { type: "kill", state: doc.state, scope: doc.scope }, audit: entry() });
  }
  if (action === "kill_clear") {
    const code = String(h["x-qd-step-up"] ?? "");
    if (!code) return send(res, 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_MISSING"] });
    if (code !== STEP_UP) return send(res, 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] });
    if (typeof doc.reason_code !== "string" || !/^[A-Z0-9_]{2,32}$/.test(doc.reason_code)) return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
    const target = doc.scope === "engine" ? ctl.kill.engines[String(doc.engine)] : ctl.kill.root;
    if (!target) return send(res, 422, { error: "UNKNOWN_ENGINE", codes: ["UNKNOWN_ENGINE"] });
    const lowered = doc.lower_to === 1 || doc.lower_to === 2 ? doc.lower_to : null;
    target.state = lowered;
    endYes("kill_clear", doc.reason_code);
    return send(res, 200, { record: { type: "kill_clear", scope: doc.scope }, lowered_to: lowered, audit: entry() });
  }
  if (action === "close_delivery") {
    if (doc.engine !== "execution" && !ctl.kill.engines[String(doc.engine)]) return send(res, 422, { error: "UNKNOWN_ENGINE", codes: ["UNKNOWN_ENGINE"] });
    if (typeof doc.symbol_ref !== "string" || !(typeof doc.qty === "number" && doc.qty > 0)) return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
    return send(res, 200, { record: { type: "close_delivery", engine: doc.engine }, audit: entry() });
  }
  if (action === "standing_grant") {
    // As the api does: the owner's one-time code, the one environment it takes, then the yes with its figures.
    const code = String(h["x-qd-step-up"] ?? "");
    if (!code) return send(res, 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_MISSING"] });
    if (code !== STEP_UP) return send(res, 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] });
    if (doc.env !== "paper") return send(res, 422, { error: "GRANT_REFUSED", codes: ["AUTO_NOT_PAPER"] });
    const { account_ref, env, ...figures } = doc;
    const at = iso(Date.now());
    // The server's last night decision is older than a yes given now, as it is on the real desk.
    // So is the order service's last report: it has not answered this yes yet.
    auto = autoAnswer({ granted: true, granted_at: at, grant_figures: figures, grant_figures_sha256: "0".repeat(64), figures_match: true, figures_checked_at: iso(Date.now() - 3_600_000) }, { state: "on", reported_at: iso(Date.now() - 20_000) });
    return send(res, 200, { record: { type: "standing_grant", account_ref, env }, audit: entry() });
  }
  if (action === "standing_revoke") {
    // No code is asked for, and it is accepted whatever stands, also when nothing does. With no account named
    // it ends every standing yes, and the answer names the api's own account. No other key is taken.
    if ((doc.account_ref ?? null) !== null && typeof doc.account_ref !== "string") return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
    if (Object.keys(doc).some((k) => k !== "account_ref")) return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
    const was_granted = auto?.granted === true;
    auto = autoAnswer({}, { reported_at: iso(Date.now()) });
    return send(res, 200, { record: { type: "standing_revoke", account_ref: doc.account_ref ?? ACCOUNT }, audit: entry(), was_granted });
  }
  return send(res, 404, { error: "NOT_FOUND", codes: ["NOT_FOUND"] });
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;
    if (path === "/__scenario" && req.method === "POST") {
      scenario = JSON.parse(await readBody(req)).scenario as Scenario;
      return send(res, 200, { scenario });
    }
    if (path === "/__reset") {
      reset();
      return send(res, 200, { ok: true });
    }
    if (path === "/__log") return send(res, 200, log);
    if (path === "/__auto" && req.method === "POST") {
      // `{ "auto": {...} }` sets the control state's `auto`; `{ "auto": null }` serves a state with none.
      auto = ((JSON.parse(await readBody(req)) as { auto?: Record<string, unknown> | null }).auto ?? undefined) as Record<string, unknown> | undefined;
      return send(res, 200, { auto: auto ?? null });
    }
    if (path === "/__auto_report" && req.method === "POST") {
      // The order service's next report comes in: what it said last, received now. Only the time of its last report moves.
      // To the millisecond: a yes is dated to the second it was given in, and a report of that same second is not after it.
      if (auto !== undefined && typeof auto.switch === "object" && auto.switch !== null) auto = { ...auto, switch: { ...(auto.switch as Record<string, unknown>), reported_at: new Date().toISOString() } };
      return send(res, 200, { auto: auto ?? null });
    }
    if (path === "/__emit") {
      return send(res, 200, { clients: emit(url.searchParams.get("kind") ?? "snapshot") });
    }
    if (path === "/__orders") {
      const q = url.searchParams;
      // `replay=k`: the frame written k frames ago, written again as it was.
      const replay = Number(q.get("replay") ?? 0);
      if (replay > 0) {
        const frame = frames.at(-replay);
        if (frame) for (const c of sseClients) c.write(frame);
      } else emitOrders(q.get("engine") ?? "gap_hunter", q.get("event") ?? "sent", Number(q.get("n") ?? 1), q.get("unsent") === "1");
      return send(res, 200, { clients: sseClients.size, cursor });
    }
    if (path === "/__stream") {
      // `rewind=n`: the stream's cursor goes back to n, as after the api's journal was put back from a copy.
      const rewind = url.searchParams.get("rewind");
      if (rewind !== null) {
        cursor.o = Number(rewind);
        cursor.s = 0;
        // The copy holds nothing journalled after it was taken.
        fx.orders = fx.orders.filter((o) => o.id <= cursor.o);
        return send(res, 200, { cursor });
      }
      quiet = url.searchParams.get("quiet") === "1";
      return send(res, 200, { quiet });
    }
    if (path === "/__clients") return send(res, 200, { clients: sseClients.size });
    if (path === "/livez") return send(res, 200, { status: "ok" });
    if (path === "/readyz") return scenario === "down" ? send(res, 503, { status: "not_ready" }) : send(res, 200, { status: "ready" });
    if (path.startsWith("/control/") && req.method === "POST" && path !== "/control/state") return control(req, res, path.slice("/control/".length));
    if (req.method !== "GET") return send(res, 404, { error: "NOT_FOUND", codes: ["NOT_FOUND"] });
    if (!verified(req)) return unauthorized(res);
    // "hang": every read answers later than the console waits for one (5 s), as a stalled api does. "slow": every read
    // answers, but only after a while, so each part of a page arrives after its frame. The stream and every control
    // request are answered at once.
    const waitMs = path === "/sse" ? 0 : scenario === "hang" ? HANG_MS : scenario === "slow" ? SLOW_MS : 0;
    log.push({ method: "GET", path: req.url ?? "", headers: {}, body: "" });
    if (waitMs > 0) await new Promise((done) => setTimeout(done, waitMs));
    if (scenario === "down") return send(res, 503, { error: "INTERNAL", codes: ["INTERNAL"] });
    const f = view();
    const need = path.startsWith("/snapshot/") ? "snapshot" : path.startsWith("/api/edition/") ? "edition" : READ_OF[path];
    if (!need) return send(res, 404, { error: "NOT_FOUND", codes: ["NOT_FOUND"] });
    if (!READS.has(need)) return send(res, 403, { error: "KEY_SCOPE", codes: ["KEY_SCOPE"] });
    if (path === "/sse") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      if (!quiet) res.write(`: quantdesk-api sse ${STREAM_MARK}, resume with Last-Event-ID o${cursor.o};s${cursor.s}\n\n`);
      sseClients.add(res);
      const t = setInterval(() => (quiet ? undefined : res.write(": keep-alive\n\n")), 5000);
      req.on("close", () => {
        clearInterval(t);
        sseClients.delete(res);
      });
      return;
    }
    if (path === "/control/state") return send(res, 200, auto === undefined ? f.control : { ...f.control, auto });
    if (path === "/health") return send(res, 200, f.health);
    if (path === "/audit") return send(res, 200, f.audit);
    if (path.startsWith("/snapshot/")) {
      if (scenario === "snapshots_down" || scenario === "armed_snapshots_down" || (scenario === "over_limit_unread" && path.endsWith("/options_clone"))) return send(res, 503, { error: "INTERNAL", codes: ["INTERNAL"] });
      const s = f.snapshots[decodeURIComponent(path.slice("/snapshot/".length))];
      return s ? send(res, 200, s) : send(res, 404, { error: "NO_SNAPSHOT", codes: ["NO_SNAPSHOT"] });
    }
    if (path === "/orders") {
      const engine = url.searchParams.get("engine");
      // As the api lists them (reads.py): newest first, at most `limit`, under `before_id`, and the last row's id to go on from.
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 200), 500);
      const before = Number(url.searchParams.get("before_id") ?? 0);
      const events = f.orders
        .filter((o) => (!engine || (o.event as { engine?: string }).engine === engine) && (before <= 0 || o.id < before))
        .sort((a, b) => b.id - a.id)
        .slice(0, limit);
      return send(res, 200, { events, next_before_id: events.at(-1)?.id ?? null });
    }
    if (path === "/trades") {
      if (!url.searchParams.get("since")?.match(/(Z|[+-]\d\d:\d\d)$/)) return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
      return send(res, 200, f.trades);
    }
    if (path === "/deliveries") {
      if (scenario === "first_live") return send(res, 404, { error: "NO_SNAPSHOT", codes: ["NO_SNAPSHOT"] });
      const deliveries =
        scenario === "delivered"
          ? [
              { id: `dlv-${nyDay8(Date.now())}-0001`, symbol_ref_only: false, qty: 100, kind: "exercise", date: `${nyDay8(Date.now()).slice(0, 4)}-${nyDay8(Date.now()).slice(4, 6)}-${nyDay8(Date.now()).slice(6)}`, closed: false, account_ref: "live-main" },
              { id: "dlv-20261120-0001", symbol_ref_only: false, qty: 100, kind: null, date: "2026-11-20", closed: true, account_ref: "live-main" },
            ]
          : [];
      return send(res, 200, { deliveries, sources: [{ account_ref: "live-main", as_of: iso(Date.now() - 3000), age_s: 3, stale: false, reported: true }] });
    }
    if (path === "/decisions") {
      const engine = url.searchParams.get("engine") ?? "";
      const day = url.searchParams.get("day") ?? "";
      if (!/^[a-z][a-z0-9_]{1,23}$/.test(engine) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return send(res, 422, { error: "INVALID", codes: ["INVALID"] });
      const busy = scenario === "options_trade";
      return send(res, 200, { engine, day, source: "order_events", intents: busy ? 1 : 0, entries: busy ? 1 : 0, accepted: busy ? 1 : 0, filled: busy ? 1 : 0, refused: 0, refused_by_code: {}, candidates: "not in snapshot", signals: "not in snapshot" });
    }
    if (path === "/calendar") {
      // The audited production had no calendar source: market-data's 503, passed through by the api.
      if (scenario === "first_live" || scenario === "expiry_no_calendar") return send(res, 503, { error: "CALENDAR_UNAVAILABLE", codes: ["CALENDAR_UNAVAILABLE", "CALENDAR_NO_SOURCE"] });
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      const days = [];
      for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) {
        const date = new Date(t).toISOString().slice(0, 10);
        const wd = new Date(t).getUTCDay();
        // A contract that expires today is only held on a session day, so today is one whatever day the test runs on.
        const today = date.replaceAll("-", "") === nyDay8(Date.now());
        const open = (wd !== 0 && wd !== 6) || (today && (scenario === "options_trade" || scenario === "expiry_half_day"));
        const half = today && scenario === "expiry_half_day";
        days.push({ date, open: open ? iso(nyInstant(date, 9, 30)) : null, close: open ? iso(nyInstant(date, half ? 13 : 16, 0)) : null, half_day: half });
      }
      return send(res, 200, { schema: "quantdesk/calendar@1", as_of: iso(Date.now() - 60_000), from, to, days });
    }
    if (path === "/api/focus") return scenario === "first_live" ? send(res, 404, { error: "NO_EDITION", codes: ["NO_EDITION"] }) : send(res, 200, f.focus);
    if (path === "/readiness") {
      // The api answers 404 NO_READINESS until the owner puts /data/config/readiness.json on the host. One scenario serves a copy.
      if (scenario !== "readiness_api") return send(res, 404, { error: "NO_READINESS", codes: ["NO_READINESS"] });
      return send(res, 200, { ...committedReadiness, as_of: "2026-12-06" });
    }
    if (path.startsWith("/api/edition/")) {
      const day = path.slice("/api/edition/".length);
      return day === (f.edition as { session: string }).session ? send(res, 200, f.edition) : send(res, 404, { error: "NO_EDITION", codes: ["NO_EDITION"] });
    }
    {
      const kind = path.slice(1) as keyof Fixtures["reports"];
      if (f.reports[kind]) {
        const engine = url.searchParams.get("engine");
        const list = f.reports[kind].filter((r) => !engine || r.engine === engine);
        return send(res, 200, { kind: path.slice(1), reports: list });
      }
    }
    return send(res, 200, {});
  })().catch(() => send(res, 500, { error: "INTERNAL" }));
});

server.listen(port, "127.0.0.1", () => console.log(`mock api on ${port}`));
