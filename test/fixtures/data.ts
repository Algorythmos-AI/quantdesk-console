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
    positions: gap
      ? [{ asset_class: "stock", symbol: "AAA", occ: null, qty: 1, avg_price: 10.5, protected_at_broker: true, stop_order_ids: ["b-stop-1"] }]
      : [],
    working_orders: gap
      ? [{ client_order_id: `qd-gap_hunter-20261201-0000000000000001-p1`, broker_order_id: "b-stop-1", kind: "protect", side: "sell", type: "stop", qty: 1, limit_price: null, stop_price: 10, broker_status: "new" }]
      : [],
    health: { status: "ok", codes: [] },
    slo: { order_ack_p95_ms: 120, journal_lag_ms: 3, quote_age_ms: gap ? 200 : 900, heartbeat_age_s: 1 },
    ...over,
  };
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
  tca: Record<string, unknown>[];
  drift: Record<string, unknown>[];
}

export function buildFixtures(nowMs: number): Fixtures {
  // Entries at 09:45 New York are not needed: today's events sit a few minutes before now so they fall on today's date.
  const events: Record<string, unknown>[] = [];
  let seq = 1;
  let n = 1;
  for (const engine of ENGINES) {
    for (const back of [3, 2, 1]) {
      events.push(...cleanSession(engine, nowMs - back * DAY, n++, seq));
      seq += 4;
    }
    events.push(...cleanSession(engine, nowMs - 60_000, n++, seq));
    seq += 4;
  }
  const orders = events.map((event, i) => ({ id: i + 1, event })).reverse();

  const mk = (kind: string, engine: string, back: number, metrics: Record<string, number>, rows: Record<string, unknown>[]) => ({
    schema: "quantdesk/research_report@1",
    kind,
    run_id: `${kind}-${engine}-${back}`,
    as_of: iso(nowMs - back * DAY),
    session: new Date(nowMs - back * DAY).toISOString().slice(0, 10),
    engine,
    metrics,
    rows,
  });
  const tca = [3, 2, 1].map((b) => mk("tca", "gap_hunter", b, { slippage_arrival_bps: 1 + b * 0.5, fill_rate: 0.9, seconds_to_first_fill_mean: 2.5 }, []));
  const drift = [
    mk("drift", "gap_hunter", 3, { agreement_rate: 0.9 }, [
      { key: "d-1", values: { live_r: 1.2, booked: 1 } },
      { key: "d-2", values: { live_r: -1, booked: 1 } },
    ]),
    mk("drift", "gap_hunter", 2, { agreement_rate: 0.95 }, [
      { key: "d-3", values: { live_r: 0.6, booked: 1 } },
      { key: "d-4", values: { live_r: 2.1, booked: 1 } },
      { key: "d-5", values: { live_r: -3, booked: 0 } },
    ]),
  ];

  const check = (name: string, status = "ok", code: string | null = null) => ({ name, status, code });
  const health = {
    as_of: iso(nowMs),
    status: "ok",
    api: { status: "ok", contracts_sha256: "0".repeat(64), checks: [{ name: "database", status: "ok", code: null, observed_at: iso(nowMs) }] },
    services: [
      { service: "execution", status: "ok", code: null, expected: true, age_s: 4, version: "0.1.0", reported_at: iso(nowMs - 4000), checks: ["journal", "broker_view", "reconcile", "lease", "stream", "calendar"].map((x) => check(x)) },
      { service: "market-data", status: "ok", code: null, expected: true, age_s: 6, version: "0.1.0", reported_at: iso(nowMs - 6000), checks: ["entitlement", "stream_sip", "stream_opra", "halts", "budget", "calendar", "tape"].map((x) => check(x)) },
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
    ENGINES.map((e) => [e, { snapshots: [{ account_ref: ACCOUNT, engine: e, as_of: iso(nowMs - 3000), age_s: 3, stale: false, state: engineState(e) }] }]),
  );
  const audit = {
    head: { seq: 1, hash: "a".repeat(64) },
    window_ok: true,
    rows: [{ seq: 1, ts: iso(nowMs - 3_600_000), actor: "owner", action: "arm", account_ref: ACCOUNT, scope: null, engine: null, payload: "{}", prev_hash: "0".repeat(64), hash: "a".repeat(64) }],
  };
  return { control, snapshots, orders, health, audit, tca, drift };
}
