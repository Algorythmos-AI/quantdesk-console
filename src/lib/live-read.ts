import "server-only";
import type { OrdersAnswer, SnapshotAnswer } from "./live-store";
import { liveAnswer } from "./live-view";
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
 * answers (lib/live-view.ts `liveAnswer` holds the rules). Never throws: a read that fails is a value (`fail`).
 */
export function readLive(engine: string, withOrders = true, signal?: AbortSignal): Promise<{ orders: OrdersAnswer | null; snapshot: SnapshotAnswer }> {
  // `signal`: the page that asked has gone away or given up; the reads of the api are given up on with it.
  return liveAnswer({ orders: withOrders ? (since) => readOrdersAll(engine, { since, signal }) : null, snapshot: () => readSnapshot(engine, signal) }, nyDate(Date.now()), Date.now);
}
