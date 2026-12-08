import type { ApiResult } from "./api";
import { markAgeAt } from "./freshness";
import type { Fail, LiveOrder, OrdersAnswer, PositionView, SnapshotAnswer } from "./live-store";
import { ladder } from "./now-state";
import { intentDay } from "./ny";
import { positionFacts } from "./options-day";
import type { Counted, OrderEvent, SnapshotRow } from "./types";

// What the server hands the browser's live layer (lib/live-store.ts) of one engine: today's order events and the
// positions of its snapshot, as figures the panels draw. Worked out here, on the server, by the draw of a page and by
// the read behind GET /api/live/<engine> alike, so both give the browser the same thing. No broker id, no broker text
// and no account label is in it.

export type OrdersRead = ApiResult<Counted<OrderEvent & { id: number }> & { older: boolean }>;
export type SnapshotRead = ApiResult<Counted<SnapshotRow>>;

const failOf = (r: { reason: string; code: string | null }): Fail => ({ reason: r.reason, code: r.code });

/** The fields of an order event the page draws from. */
export function orderFacts(e: OrderEvent & { id: number }): LiveOrder {
  return { id: e.id, event: e.event, seq: e.seq, intent_id: e.intent_id, engine: e.engine, client_order_id: e.client_order_id, qty_filled: e.qty_filled, avg_price: e.avg_price, reason_code: e.reason_code, ts: e.ts };
}

/** `startedAt`: the console's clock when the read was started; `stamp`: when its answer is drawn; `today`: the New York day. */
export function ordersAnswer(r: OrdersRead, startedAt: number, stamp: number, today: string): OrdersAnswer {
  const none = { rows: [], skipped: 0, older: false, read: 0, head: 0, lastTs: null, today, startedAt, stamp };
  if (!r.ok) return { ...none, fail: failOf(r) };
  const all = r.data.rows;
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
    rows: all.filter((e) => intentDay(e.intent_id) === today).map(orderFacts),
    skipped: r.data.skipped,
    // Today's list is short of rows only when the read stopped at its cap before it reached an earlier day.
    older: r.data.older && (oldestDay === null || oldestDay >= today),
    read: all.length + r.data.skipped,
    head,
    lastTs,
    fail: null,
  };
}

/** `events`: the engine's order events as read (they tie a position to the intent that entered it); `nowMs`: the console's clock. */
export function snapshotAnswer(r: SnapshotRead | undefined, events: readonly OrderEvent[], nowMs: number, startedAt: number, stamp: number): SnapshotAnswer {
  if (r === undefined) return { view: null, skipped: 0, startedAt, stamp, fail: null };
  if (!r.ok) return { view: null, skipped: 0, startedAt, stamp, fail: failOf(r) };
  const row = r.data.rows[0] ?? null;
  if (row === null) return { view: null, skipped: r.data.skipped, startedAt, stamp, fail: null };
  const positions: PositionView[] = row.state.positions.map((p, i) => {
    const facts = positionFacts(row.state, i, events, nowMs);
    return {
      key: `${p.symbol}-${p.occ ?? i}`,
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
  });
  return { view: { ageS: row.age_s, stale: row.stale, positions }, skipped: r.data.skipped, startedAt, stamp, fail: null };
}
