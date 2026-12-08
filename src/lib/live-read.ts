import "server-only";
import type { OrdersAnswer, SnapshotAnswer } from "./live-store";
import { ordersAnswer, snapshotAnswer } from "./live-view";
import { nyDate } from "./ny";
import { readOrdersAll, readSnapshot, type OrdersList } from "./reads";
import type { ApiResult } from "./api";

/** An engine's order events as a page's draw reads them (every page, back to the cap), with the console's clock when the read was started. */
export interface StartedOrders {
  orders: ApiResult<OrdersList>;
  startedAt: number;
}
export async function startOrders(engine: string): Promise<StartedOrders> {
  const startedAt = Date.now();
  return { orders: await readOrdersAll(engine), startedAt };
}

/**
 * One engine's order events and snapshot, read now, for the browser's live layer: what GET /api/live/<engine>
 * answers. The order events are read back to the start of today and no further, since only today's rows are handed
 * over. Never throws: a read that fails is a value (`fail`), as on every page.
 */
export async function readLive(engine: string, withOrders = true): Promise<{ orders: OrdersAnswer | null; snapshot: SnapshotAnswer }> {
  const startedAt = Date.now();
  const today = nyDate(startedAt);
  if (!withOrders) {
    // A page that shows the engine's positions and not its order events: the snapshot alone.
    const snap = await readSnapshot(engine);
    const now = Date.now();
    return { orders: null, snapshot: snapshotAnswer(snap, [], now, startedAt, now) };
  }
  const [orders, snap] = await Promise.all([readOrdersAll(engine, { since: today }), readSnapshot(engine)]);
  const now = Date.now();
  return { orders: ordersAnswer(orders, startedAt, now, today), snapshot: snapshotAnswer(snap, orders.ok ? orders.data.rows : [], now, startedAt, now) };
}
