import type { ApiResult } from "./api";
import { sessionOf } from "./morning";
import { morningInput, type MorningReads } from "./morning-input";
import { intentDay, nyDate } from "./ny";
import { codesOf, isFault, legOf, refusalWords } from "./options-day";
import { readOrdersBackTo, TRADES_LIMIT, type OrdersList } from "./reads";
import { endingName, setupName } from "./scorecard";
import type { BookedTrade, OrderEvent, TradesView } from "./types";

// What each trader did in the night reported, from the order messages and the booked trades the api serves. What it
// looked at and passed on stays in its own record on the host and is not served: the page says so (components/night-story.tsx).

/** `whole`: all of the night is in the answer. `part`: some may be missing, so nothing is said not to have happened. */
export type ReadState = "whole" | "part" | "unread";

export interface Bought {
  id: string;
  /** The first fill; null when no order message of it is on file. */
  at: string | null;
  qty: number | null;
  price: number | null;
  /** Known from the closed trade only: the order messages carry no symbol. */
  symbol: string | null;
  assetClass: BookedTrade["assetClass"];
  /** The bot's own name for the setup it bought on; null until the trade is booked. */
  setup: string | null;
  /** `open`: no sale on file, from a whole read of the trades. */
  state: "closed" | "open" | "not_known";
  ending: string | null;
  usd: number | null;
  closedAt: string | null;
  /** The stop order that protects it: seen placed, once found missing by the order service's check, or no word of it. */
  stop: "placed" | "was_missing" | "not_on_file";
}

/** Requests the order service or the broker refused for the same reasons. */
export interface Refused {
  key: string;
  words: string;
  /** A fault in the desk, not a limit that did its job. */
  fault: boolean;
  n: number;
  /** Of them, those the record shows to be a buy. The others may be a buy or a sale. */
  buys: number;
  first: string;
  last: string;
}

export interface EngineStory {
  engine: string;
  orders: ReadState;
  /** The orders' answer as it failed, for the words of the failure. */
  failed: Extract<ApiResult<OrdersList>, { ok: false }> | null;
  trades: ReadState;
  bought: Bought[];
  /** Buy orders withdrawn or run out with nothing bought. */
  unfilled: number;
  /** Buy orders sent whose end is not on file. */
  unsettled: number;
  refused: Refused[];
  /** Requests on file with nothing of what became of them. */
  unanswered: number;
  /** Trades bought on an earlier night that closed on this day. */
  earlier: number;
}

export interface NightStory {
  /** The session told of; null when which one it is could not be read. */
  day: string | null;
  engines: EngineStory[];
}

const isFill = (e: OrderEvent) => e.event === "fill" || e.event === "partial_fill";

/** What was bought over all buy orders of one request: a fill row carries its own order's running count and average. */
function filled(fills: readonly OrderEvent[]): { qty: number; price: number | null } {
  const byOrder = new Map<string, OrderEvent>();
  for (const e of fills) {
    const had = byOrder.get(e.client_order_id!);
    if (!had || (e.qty_filled ?? 0) >= (had.qty_filled ?? 0)) byOrder.set(e.client_order_id!, e);
  }
  const last = [...byOrder.values()];
  const qty = last.reduce((a, e) => a + (e.qty_filled ?? 0), 0);
  const priced = qty > 0 && last.every((e) => e.avg_price !== null);
  return { qty, price: priced ? last.reduce((a, e) => a + (e.qty_filled ?? 0) * e.avg_price!, 0) / qty : null };
}

function boughtOf(id: string, events: readonly OrderEvent[], trade: BookedTrade | undefined, trades: ReadState): Bought {
  const fills = events.filter((e) => isFill(e) && legOf(e.client_order_id) === "entry");
  const got = fills.length > 0 ? filled(fills) : null;
  // A sale on file with no booked trade: closed in whole or in part, and which is not known here.
  const sold = events.some((e) => isFill(e) && legOf(e.client_order_id) !== "entry");
  return {
    id,
    at: fills[0]?.ts ?? null,
    qty: trade?.qty ?? got?.qty ?? null,
    price: trade?.entryAvg ?? got?.price ?? null,
    symbol: trade?.symbol ?? null,
    assetClass: trade?.assetClass ?? null,
    setup: trade ? setupName(trade) : null,
    state: trade ? "closed" : trades === "whole" && !sold ? "open" : "not_known",
    ending: trade ? endingName(trade) : null,
    usd: trade?.realisedUsd ?? null,
    closedAt: trade?.closedAt ?? null,
    stop: events.some((e) => e.event === "protect_missing") ? "was_missing" : events.some((e) => e.event === "protected" || e.event === "rerested") ? "placed" : "not_on_file",
  };
}

type Outcome = { kind: "unfilled" | "unsettled" | "unanswered" } | { kind: "refused"; by: OrderEvent; buy: boolean };

/** What became of a request that bought nothing. */
function outcomeOf(events: readonly OrderEvent[]): Outcome {
  const orders = events.filter((e) => legOf(e.client_order_id) === "entry");
  const ended = new Set(orders.filter((e) => e.event === "cancel_confirmed" || e.event === "rejected").map((e) => e.client_order_id));
  if (orders.some((e) => e.event === "sent" && !ended.has(e.client_order_id))) return { kind: "unsettled" };
  if (orders.some((e) => e.event === "cancel_confirmed" || (e.event === "rejected" && e.reason_code === "BROKER_EXPIRED"))) return { kind: "unfilled" };
  // The service's own answer to the request, where there is one, says every reason; an order's row says the last.
  const own = events.filter((e) => e.event === "rejected" && e.client_order_id === null).at(-1);
  const by = own ?? orders.filter((e) => e.event === "rejected").at(-1);
  return by ? { kind: "refused", by, buy: orders.length > 0 } : { kind: "unanswered" };
}

export function engineStory(engine: string, day: string, orders: ApiResult<OrdersList>, trades: ApiResult<TradesView>): EngineStory {
  const rows = orders.ok ? [...orders.data.rows].sort((a, b) => a.seq - b.seq || a.id - b.id) : [];
  const whole = orders.ok && !orders.data.older && orders.data.skipped === 0 && rows.every((e) => intentDay(e.intent_id) !== null);
  const t = trades.ok ? trades.data : null;
  const tradesState: ReadState = t === null ? "unread" : t.unpriced > 0 || t.skipped > 0 || t.trades.length + t.skipped >= TRADES_LIMIT ? "part" : "whole";
  const own = (t?.trades ?? []).filter((x) => x.engine === engine);
  const booked = new Map(own.filter((x) => intentDay(x.intentId) === day).map((x) => [x.intentId, x]));

  const byIntent = new Map<string, OrderEvent[]>([...booked.keys()].map((id) => [id, []]));
  for (const e of rows) if (intentDay(e.intent_id) === day) byIntent.set(e.intent_id, [...(byIntent.get(e.intent_id) ?? []), e]);

  const s: EngineStory = { engine, orders: !orders.ok ? "unread" : whole ? "whole" : "part", failed: orders.ok ? null : orders, trades: tradesState, bought: [], unfilled: 0, unsettled: 0, refused: [], unanswered: 0, earlier: 0 };
  const refused = new Map<string, Refused>();
  for (const [id, events] of byIntent) {
    if (booked.has(id) || events.some((e) => isFill(e) && legOf(e.client_order_id) === "entry")) {
      s.bought.push(boughtOf(id, events, booked.get(id), tradesState));
      continue;
    }
    const o = outcomeOf(events);
    if (o.kind !== "refused") {
      s[o.kind] += 1;
      continue;
    }
    const codes = codesOf(o.by);
    const key = codes.join(" ");
    const g = refused.get(key);
    if (!g) refused.set(key, { key, words: codes.length === 0 ? refusalWords(null) : codes.map(refusalWords).join(" "), fault: codes.length === 0 || codes.some(isFault), n: 1, buys: Number(o.buy), first: o.by.ts, last: o.by.ts });
    else Object.assign(g, { n: g.n + 1, buys: g.buys + Number(o.buy), first: o.by.ts < g.first ? o.by.ts : g.first, last: o.by.ts > g.last ? o.by.ts : g.last });
  }
  s.bought.sort((a, b) => (a.at ?? "~").localeCompare(b.at ?? "~"));
  // A fault first: it is the one that says something about the desk.
  s.refused = [...refused.values()].sort((a, b) => Number(b.fault) - Number(a.fault) || b.n - a.n);
  s.earlier = own.filter((x) => {
    const closed = Date.parse(x.closedAt);
    const from = intentDay(x.intentId);
    return from !== null && from < day && Number.isFinite(closed) && nyDate(closed) === day;
  }).length;
  return s;
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The night in a sentence or two. That nothing happened is said only from a whole read, and never why. */
export function summaryOf(s: EngineStory): string {
  const said = [
    s.bought.length > 0 ? `Bought ${times(s.bought.length)}.` : null,
    s.unfilled > 0 ? `${many(s.unfilled, "buy order")} ended with nothing bought.` : null,
    s.unsettled > 0 ? `${many(s.unsettled, "buy order")} went out and how it ended is not on file.` : null,
    s.refused.length > 0 ? `${many(s.refused.reduce((a, r) => a + r.n, 0), "request was", "requests were")} refused.` : null,
  ].filter((x) => x !== null);
  if (said.length > 0) return said.join(" ");
  if (s.unanswered > 0) return `${many(s.unanswered, "message")} from the trader ${s.unanswered === 1 ? "is" : "are"} on file, and nothing of what became of ${s.unanswered === 1 ? "it" : "them"}.`;
  if (s.orders === "whole") return "No order from this night is on file. That alone does not say why: it may have found nothing to buy, or it may not have run.";
  return "What it did is not known.";
}

/** The story of the night the page reports, read after the page's own reads have said which night that is. */
export async function readNightStory(reads: Promise<MorningReads>): Promise<NightStory> {
  const r = await reads;
  const day = sessionOf(morningInput(r).night);
  if (day === null) return { day: null, engines: [] };
  const engines = await Promise.all(r.engines.map(async (e) => engineStory(e, day, await readOrdersBackTo(e, day), r.trades)));
  return { day, engines };
}
