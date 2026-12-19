// The seeded desk the tests read. It lives only under test/: nothing here ships. Every document is built to the
// vendored contracts (test/unit/fixtures.test.ts validates each one), and times are relative to `nowMs` so the same
// data is "fresh" whenever a run starts.

export const ENGINES = ["gap_hunter", "options_clone"] as const;
export const ACCOUNT = "live-main";

export const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const nyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** YYYYMMDD in New York for an instant. */
export const nyDay8 = (ms: number): string => nyFmt.format(new Date(ms)).replaceAll("-", "");

export function intentId(engine: string, ms: number, n: number): string {
  return `qd-${engine}-${nyDay8(ms)}-${n.toString(16).padStart(16, "0")}`;
}

export function engineState(engine: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  const gap = engine === "gap_hunter";
  return {
    engine,
    armed: true,
    kill_state: 0,
    budget_usd: gap ? 50 : 70,
    used_usd: gap ? 10.5 : 0,
    left_usd: gap ? 39.5 : 70,
    latches: [],
    entries_off_codes: [],
    disarmed_codes: [],
    positions: gap
      ? [{ asset_class: "stock", symbol: "AAA", occ: null, qty: 1, avg_price: 10.5, protected_at_broker: true, stop_order_ids: ["b-stop-1"], mark_price: null, mark_at: null }]
      : [],
    working_orders: gap
      ? [{ client_order_id: `qd-gap_hunter-20261201-0000000000000001-p1`, broker_order_id: "b-stop-1", kind: "protect", side: "sell", type: "stop", qty: 1, limit_price: null, stop_price: 10, broker_status: "new" }]
      : [],
    health: { status: "ok", codes: [] },
    slo: { order_ack_p95_ms: 120, journal_lag_ms: 3, quote_age_ms: gap ? 200 : 900, heartbeat_age_s: 1 },
    ...over,
  };
}

/** The first millisecond of `nowMs`'s New York day. */
export function nyDayStart(nowMs: number): number {
  let lo = nowMs - 2 * 86_400_000;
  let hi = nowMs; // nyDay8(hi) is today; nyDay8(lo) is not
  const today = nyDay8(nowMs);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (nyDay8(mid) === today) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * An instant `backMs` before now that is still today in New York: `nowMs - backMs`, or just after New York midnight
 * when that would fall on yesterday. Every fixture event meant as "today" is dated through this, so no test depends on
 * the minutes after New York midnight (when "a few minutes ago" is yesterday's session).
 */
export function todayMs(nowMs: number, backMs: number): number {
  const at = nowMs - backMs;
  return at >= nyDayStart(nowMs) ? at : nyDayStart(nowMs) + 1_000;
}

export function orderEvent(engine: string, ms: number, seq: number, n: number, over: Record<string, unknown>): Record<string, unknown> {
  const intent = intentId(engine, ms, n);
  return {
    schema: "quantdesk/order_event@1",
    event: "sent",
    seq,
    intent_id: intent,
    engine,
    account_ref: ACCOUNT,
    client_order_id: `${intent}-e1`,
    broker_order_id: null,
    broker_status: null,
    qty_filled: null,
    avg_price: null,
    reason_code: null,
    raw: null,
    ts: iso(ms),
    ...over,
  };
}

const DAY = 86_400_000;

/** One clean session of events for an engine: intent, sent, entry fill, protected. */
function cleanSession(engine: string, at: number, n: number, seq0: number): Record<string, unknown>[] {
  const intent = intentId(engine, at, n);
  const base = { intent_id: intent };
  return [
    orderEvent(engine, at, seq0, n, { ...base, event: "intent_received", client_order_id: null }),
    orderEvent(engine, at + 1000, seq0 + 1, n, { ...base, event: "sent", broker_order_id: `b-${n}` }),
    orderEvent(engine, at + 3000, seq0 + 2, n, { ...base, event: "fill", broker_order_id: `b-${n}`, broker_status: "filled", qty_filled: 1, avg_price: 10.5 }),
    orderEvent(engine, at + 4000, seq0 + 3, n, { ...base, event: "protected", client_order_id: `${intent}-p1`, broker_order_id: "b-stop-1" }),
  ];
}

export interface Fixtures {
  control: Record<string, unknown>;
  snapshots: Record<string, Record<string, unknown>>;
  /** Newest first, as the api lists them. */
  orders: { id: number; event: Record<string, unknown> }[];
  health: Record<string, unknown>;
  audit: Record<string, unknown>;
  /** Newest first, as the api lists them: research's own report documents (`days[]`), and the api-local gate report. */
  reports: Record<"tca" | "drift" | "attribution" | "replay" | "gates", Record<string, unknown>[]>;
  trades: Record<string, unknown>;
  focus: Record<string, unknown>;
  edition: Record<string, unknown>;
}

export function buildFixtures(nowMs: number): Fixtures {
  // Entries at 09:45 New York are not needed: today's session sits a minute before now, or just after New York midnight
  // when that minute is still yesterday (`todayMs`), so it always falls on today's New York date.
  const events: Record<string, unknown>[] = [];
  let seq = 1;
  let n = 1;
  const todayAt = todayMs(nowMs, 60_000);
  for (const engine of ENGINES) {
    for (const back of [3, 2, 1]) {
      events.push(...cleanSession(engine, nowMs - back * DAY, n++, seq));
      seq += 4;
    }
    events.push(...cleanSession(engine, todayAt, n++, seq));
    seq += 4;
  }
  const orders = events.map((event, i) => ({ id: i + 1, event })).reverse();

  const dayOf = (back: number) => new Date(nowMs - back * DAY).toISOString().slice(0, 10);
  const doc = (kind: string, days: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
    schema: "quantdesk/research-report",
    schema_version: 1,
    kind,
    engine: "gap_hunter",
    generated_at: iso(nowMs - 3_600_000),
    producer: { name: "quantdesk-research", version: "0.1.0" },
    days,
    ...extra,
  });
  const reports = {
    tca: [doc("tca", [3, 2, 1].map((b) => ({ day: dayOf(b), orders: 4, fill_rate_orders: 0.9, slippage_arrival_bps: 1 + b * 0.5, seconds_to_first_fill_mean: 2.5, transitions: { a_to_b: 1 } })))],
    drift: [doc("drift", [3, 2, 1].map((b) => ({ day: dayOf(b), live: 5, paper: 5, identical: 4, unexplained: b === 1 ? 1 : 0, agreement_rate: 0.9 + b * 0.01, transitions: {}, explained_by: {} })))],
    attribution: [doc("attribution", [3, 2, 1].map((b) => ({ day: dayOf(b), trades: 2, winners: 1, entry: 0.1, exit: 0.2, slippage: -0.05, fees: -0.02, net: 1.5 - b })))],
    replay: [doc("replay_parity", [3, 2, 1].map((b) => ({ day: dayOf(b), identical: true, passed: true, categories: {} })), { replay: { verdict: "insufficient", required_sessions: 20, sessions_total: 3, sessions_identical: 3, sessions_passed: 3 } })],
    gates: [{ schema: "quantdesk/research_report@1", kind: "gate", run_id: "gate-1", as_of: iso(nowMs - 3_600_000), session: dayOf(1), engine: "gap_hunter", metrics: { clean_sessions: 4, sessions_needed: 10 }, rows: [] }],
  };
  // The api lists newest first.
  for (const k of Object.keys(reports) as (keyof typeof reports)[]) reports[k].reverse();

  const closed = (n: number, back: number, r: number | null, usd: number) => ({
    intent_id: intentId("gap_hunter", nowMs - back * DAY, 100 + n),
    engine: "gap_hunter",
    asset_class: "stock",
    symbol: "AAA",
    side: "buy",
    qty: 1,
    entry_avg: 10.5,
    exit_avg: 10.5 + usd,
    realised_usd: usd,
    max_loss_usd: 0.5,
    r,
    closed_at: iso(nowMs - back * DAY),
  });
  const trades = {
    since: iso(nowMs - 90 * DAY),
    trades: [closed(5, 1, 0.4, 0.2), closed(4, 2, 2.1, 1.05), closed(3, 3, 0.6, 0.3), closed(2, 4, -1, -0.5), closed(1, 5, 1.2, 0.6)],
    open: 1,
    unpriced: 2,
  };
  const session = nyFmt.format(new Date(nowMs)); // the New York session day
  const focus = { session, items: [{ symbol: "AAA", rank: 1, bias: "breakout" }, { symbol: "MMM", rank: 2, bias: "support" }], as_of: iso(nowMs - 6 * 3_600_000) };
  const edition = {
    kind: "options",
    session,
    edition: {
      schema: "stocksdelta/options",
      session,
      tickers: [
        { symbol: "AAA", last: { high: 11, low: 10, close: 10.6 }, atr14: 0.5, expected_move: { day: 0.4, week: 0.9 }, close_strength: { pos: 0.8, chip: "STRONG" }, levels: [{ name: "PDH", price: 11 }, { name: "PDL", price: 10 }] },
        { symbol: "MMM", last: { high: 21, low: 20, close: 20.4 }, atr14: 0.9, levels: [] },
      ],
      focus: { items: [{ symbol: "AAA", rank: 1, bias: "breakout" }] },
    },
  };

  const check = (name: string, status = "ok", code: string | null = null) => ({ name, status, code });
  const health = {
    as_of: iso(nowMs),
    status: "ok",
    api: { status: "ok", contracts_sha256: "0".repeat(64), checks: [{ name: "database", status: "ok", code: null, observed_at: iso(nowMs) }] },
    services: [
      { service: "execution", status: "ok", code: null, expected: true, age_s: 4, version: "0.1.0", reported_at: iso(nowMs - 4000), checks: ["journal", "broker_view", "reconcile", "lease", "stream", "calendar", "calendar_fresh", "broker_clock", "pager"].map((x) => check(x)) },
      { service: "market-data", status: "ok", code: null, expected: true, age_s: 6, version: "0.1.0", reported_at: iso(nowMs - 6000), checks: ["entitlement", "stream_sip", "stream_opra", "halts", "budget", "calendar", "tape", "tape_encoders", "tape_headroom"].map((x) => check(x)) },
    ],
  };

  const record = {
    schema: "quantdesk/control@1",
    type: "arm",
    account_ref: ACCOUNT,
    env: "live",
    budgets: [{ engine: "gap_hunter", usd: 50 }, { engine: "options_clone", usd: 70 }],
    per_trade_max_loss_usd: 5,
    per_day_max_loss_usd: 15,
    per_week_max_loss_usd: 30,
    max_positions: 2,
    max_gross_usd: 120,
    issued_at: iso(nowMs - 3_600_000),
    expires_at: iso(nowMs + 4 * 3_600_000),
    actor: "owner",
  };
  const control = {
    as_of: iso(nowMs),
    arms: [{ account_ref: ACCOUNT, armed: true, record, seq: 1 }],
    kill: {
      root: { state: null, unreadable: false },
      engines: Object.fromEntries(ENGINES.map((e) => [e, { state: null, unreadable: false, source: null }])),
    },
    audit_head: { seq: 1, hash: "a".repeat(64) },
  };
  const snapshots = Object.fromEntries(
    ENGINES.map((e) => [e, { snapshots: [{ account_ref: ACCOUNT, engine: e, as_of: iso(nowMs - 3000), age_s: 3, stale: false, env: "live", state: engineState(e), account: { gross_usd: 10.5, broker_position_count: 1 } }] }]),
  );
  const audit = {
    head: { seq: 1, hash: "a".repeat(64) },
    window_ok: true,
    rows: [{ seq: 1, ts: iso(nowMs - 3_600_000), actor: "owner", action: "arm", account_ref: ACCOUNT, scope: null, engine: null, payload: "{}", prev_hash: "0".repeat(64), hash: "a".repeat(64) }],
  };
  return { control, snapshots, orders, health, audit, reports, trades, focus, edition };
}
