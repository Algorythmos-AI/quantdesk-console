import { createHash } from "node:crypto";
import type { ApiResult } from "./api";
import { markAgeAt } from "./freshness";
import type { AccountLabels, Fail, LiveOrder, OrdersAnswer, PositionView, SnapshotAnswer } from "./live-store";
import { ladder } from "./now-state";
import { intentDay } from "./ny";
import { positionFacts } from "./options-day";
import { ownStopsOf, stopLegOf, type Counted, type OrderEvent, type SnapshotRow } from "./types";

// What the server hands the browser's live layer (lib/live-store.ts) of one engine: today's order events and the
// positions of its snapshot, as figures the panels draw. Worked out here, on the server, by the draw of a page and by
// the read behind GET /api/live/<engine> alike, so both give the browser the same thing. No broker id, no broker text
// and no account label is in it.

export type OrdersRead = ApiResult<Counted<OrderEvent & { id: number }> & { older: boolean }>;
export type SnapshotRead = ApiResult<Counted<SnapshotRow>>;

const failOf = (r: { reason: string; code: string | null }): Fail => ({ reason: r.reason, code: r.code });

/** The fields of an order event the page draws from. */
export function orderFacts(e: OrderEvent & { id: number }, own: ReadonlySet<string>): LiveOrder {
  // Codes and the stop-leg mark only when the event has them; never raw, the broker id or the broker's status.
  return { id: e.id, event: e.event, seq: e.seq, intent_id: e.intent_id, engine: e.engine, client_order_id: e.client_order_id, qty_filled: e.qty_filled, avg_price: e.avg_price, reason_code: e.reason_code, ts: e.ts, ...(e.reason_codes ? { reason_codes: [...e.reason_codes] } : {}), ...(stopLegOf(e, own) ? { stop_leg: true } : {}) };
}

/** `startedAt`: the console's clock when the read was started; `stamp`: when its answer is drawn; `today`: the New York day. */
export function ordersAnswer(r: OrdersRead, startedAt: number, stamp: number, today: string): OrdersAnswer {
  const none = { rows: [], skipped: 0, older: false, read: 0, head: 0, lastTs: null, today, startedAt, stamp };
  if (!r.ok) return { ...none, fail: failOf(r) };
  const all = r.data.rows;
  const own = ownStopsOf(all); // every row read, so a stop rested before today still names today's stop fill
  let head = 0;
  let lastTs: string | null = null;
  let oldestDay: string | null = null;
  for (const e of all) {
    if (e.id > head) head = e.id;
    if (lastTs === null || e.ts > lastTs) lastTs = e.ts;
    const day = intentDay(e.intent_id);
    if (day !== null && (oldestDay === null || day < oldestDay)) oldestDay = day;
  }
  return {
    ...none,
    rows: all.filter((e) => intentDay(e.intent_id) === today).map((e) => orderFacts(e, own)),
    skipped: r.data.skipped,
    // Today's list is short of rows only when the read stopped at its cap before it reached an earlier day.
    older: r.data.older && (oldestDay === null || oldestDay >= today),
    read: all.length + r.data.skipped,
    head,
    lastTs,
    fail: null,
  };
}

/**
 * One engine's order events and snapshot, read now: what a read between two draws answers (GET /api/live/<engine>).
 * `read.orders` reads the order events back to the start of the New York day it is given, or as far back as a page's
 * own draw reads them when it is given none; null when the page shows no order events, and the snapshot is then read
 * alone.
 *
 * Today's events are enough for the list, and for a position entered today. A position whose entry fill is not in
 * them was entered on an earlier day: the events are then read as far back as a draw reads them, so this read and
 * the draw say the same of it. (`wide`: read that far from the start, as a draw does.)
 *
 * Each answer is stamped with the start of these reads. Never throws: a read that fails is a value.
 */
export async function liveAnswer(
  read: { orders: ((since?: string) => Promise<OrdersRead>) | null; snapshot: () => Promise<SnapshotRead> },
  today: string,
  clock: () => number,
  opts: { wide?: boolean } = {},
): Promise<{ orders: OrdersAnswer | null; snapshot: SnapshotAnswer }> {
  const startedAt = clock();
  if (read.orders === null) {
    const snap = await read.snapshot();
    const now = clock();
    return { orders: null, snapshot: snapshotAnswer(snap, [], now, startedAt, now) };
  }
  const [first, snap] = await Promise.all([read.orders(opts.wide ? undefined : today), read.snapshot()]);
  let orders = first;
  let now = clock();
  let snapshot = snapshotAnswer(snap, orders.ok ? orders.data.rows : [], now, startedAt, now);
  if (!opts.wide && orders.ok && snapshot.view !== null && snapshot.view.positions.some((p) => p.facts.inTradeS === null)) {
    const wider = await read.orders(undefined);
    if (wider.ok) {
      orders = wider;
      now = clock();
      snapshot = snapshotAnswer(snap, wider.data.rows, now, startedAt, now);
    }
  }
  return { orders: ordersAnswer(orders, startedAt, now, today), snapshot };
}

/**
 * What the snapshot says of the engine outside its positions, as a short mark the browser can only compare. The live
 * layer keeps the positions current by itself; the rest is drawn by the page, so a read whose mark differs from the
 * one before it is a reason to draw the page again. In it: arming, kill state, budgets, latches, the codes, working
 * orders, the health status and its codes. Not in it: figures that move with every mark (gross exposure), the
 * service-level figures, and any broker id.
 */
function restMark(row: SnapshotRow): string {
  const s = row.state;
  const orders = s.working_orders.map((w) => [w.client_order_id, w.kind, w.side, w.type, w.qty, w.limit_price, w.stop_price, w.broker_status]);
  const health = s.health ? [s.health.status, s.health.codes] : null;
  const said = [row.stale, s.armed, s.kill_state, s.budget_usd, s.used_usd, s.left_usd, s.latches, s.entries_off_codes ?? null, s.disarmed_codes ?? null, orders, row.account.brokerPositionCount, health];
  return createHash("sha256").update(JSON.stringify(said)).digest("hex").slice(0, 16);
}

/** Every account an engine's rows are of, sorted: a position says its account by its place in this list. */
export function accountsOf(rows: readonly { account_ref: string }[]): string[] {
  return [...new Set(rows.map((x) => x.account_ref))].sort();
}

/** A short mark of a set of accounts (sorted labels), not the labels: two marks match only for the same accounts. */
export function accountsMarkOf(accounts: readonly string[]): string {
  return createHash("sha256").update(`accounts:${accounts.join("\n")}`).digest("hex").slice(0, 12);
}

/** What a page hands its live panels to name accounts by: its own draw's labels, and their mark to check them by. */
export function accountLabels(rows: readonly { account_ref: string }[]): AccountLabels {
  const names = accountsOf(rows);
  return { names, mark: accountsMarkOf(names) };
}

/** `events`: the engine's order events as read (they tie a position to the intent that entered it); `nowMs`: the console's clock. */
export function snapshotAnswer(r: SnapshotRead | undefined, events: readonly OrderEvent[], nowMs: number, startedAt: number, stamp: number): SnapshotAnswer {
  if (r === undefined) return { view: null, rest: null, skipped: 0, startedAt, stamp, fail: null };
  if (!r.ok) return { view: null, rest: null, skipped: 0, startedAt, stamp, fail: failOf(r) };
  // Every account's row, never only the first: a position held on a second account is a position of this engine too.
  const rows = r.data.rows;
  if (rows.length === 0) return { view: null, rest: null, skipped: r.data.skipped, startedAt, stamp, fail: null };
  const used = new Map<string, number>();
  const accounts = accountsOf(rows);
  const positions: PositionView[] = rows.flatMap((row) => row.state.positions.map((p, i) => {
    const facts = positionFacts(row.state, i, events, nowMs);
    // Two trades can hold the same contract: the intent that owns the position's stop tells them apart, and stays the
    // same when another position comes or goes. One that cannot be tied to an intent is told apart by its turn.
    const intent = events.find((e) => e.broker_order_id !== null && p.stop_order_ids.includes(e.broker_order_id))?.intent_id ?? "";
    const account = accounts.indexOf(row.account_ref);
    const base = `${account}-${p.symbol}-${p.occ ?? ""}-${intent}`;
    const turn = used.get(base) ?? 0;
    used.set(base, turn + 1);
    return {
      key: turn === 0 ? base : `${base}#${turn}`,
      account,
      symbol: p.symbol,
      occ: p.occ ?? null,
      assetClass: p.asset_class,
      qty: p.qty,
      avgPrice: p.avg_price,
      protectedAtBroker: p.protected_at_broker,
      stops: p.stop_order_ids.length,
      hasMark: p.mark_price !== undefined,
      // A mark dated in the future is undated: its age is not known, so it is not read as a mark of this moment.
      markAgeS: markAgeAt(facts.markAt, nowMs),
      facts,
      ladder: ladder(row.state, i),
    };
  }));
  // The oldest row speaks for the view's age, and one late row makes it late: a figure is never newer than its source.
  const ageS = Math.max(...rows.map((x) => x.age_s));
  const stale = rows.some((x) => x.stale);
  // A row that turns unreadable changes what the page says (its "Not known" line), so the count is in the mark too.
  const rest = rows.length === 1 && r.data.skipped === 0 ? restMark(rows[0]!) : createHash("sha256").update(`${rows.map(restMark).join(",")}|${r.data.skipped}|${accounts.join(",")}`).digest("hex").slice(0, 16);
  return { view: { ageS, stale, accounts: accounts.length, accountsMark: accountsMarkOf(accounts), positions }, rest, skipped: r.data.skipped, startedAt, stamp, fail: null };
}
