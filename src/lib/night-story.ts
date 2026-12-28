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
  /**
   * The stop order that protects it, by its last word on file. `gap`: refused by the broker, never arrived there, or found
   * missing. `no_answer`: the newest one was sent, and what became of it is not on file.
   */
  stop: "placed" | "placed_after_gap" | "gap" | "no_answer" | "not_on_file";
  /** Orders to sell it that were refused. */
  salesRefused: number;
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

/** Requests that were neither refused nor done at once, for the same reason: a stop move that waits, or had nothing to do. */
export type NotDone = Pick<Refused, "key" | "words" | "n" | "first" | "last">;

/** What must be told of a held trade's stop, as it was by the end of that night. */
type HeldStop = "gap" | "no_answer" | "ended" | "placed_after_gap" | "gap_then_sold";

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
  notDone: NotDone[];
  /** Buy orders the broker turned out not to have: refused on arrival, or never arrived. The record does not say which. */
  absent: number;
  /** Requests on file with no order of their own. One to sell or to move a stop is worked under the trade it is for. */
  unanswered: number;
  /** Trades of an earlier night with an order message written on this day. */
  held: number;
  /** Of them, those whose stop the rows give a poor word of. One with no word, or only placed, is in none of these. */
  heldStops: Record<HeldStop, number>;
  /** One of those is not known to be closed by now, so Live may still say something of it. */
  heldLook: boolean;
  /** Of those told as held at the end of that night, how many are closed by now. */
  heldClosedSince: number;
  /** Trades bought on an earlier night that closed on this day. */
  earlier: number;
}

export interface NightStory {
  /** The session told of; null when which one it is could not be read. */
  day: string | null;
  engines: EngineStory[];
}

const isFill = (e: OrderEvent) => e.event === "fill" || e.event === "partial_fill";
/** A row that says something was bought: a withdrawn order's last row may be the only one that does. */
const isBuy = (e: OrderEvent) => legOf(e.client_order_id) === "entry" && (isFill(e) || (e.qty_filled ?? 0) > 0);
/** An order turned down. One that ran out (a day's stop at the close) was not. */
const turnedDown = (e: OrderEvent) => e.event === "rejected" && e.reason_code !== "BROKER_EXPIRED";
/** The last word on an order whose answer was lost: the broker does not have it. A later row may say that it does. */
const neverArrived = (e: OrderEvent) => e.event === "resolved" && e.reason_code?.startsWith("ABSENT") === true;
/** The answer to an order was lost, or is still looked for. */
const noAnswer = (e: OrderEvent) => e.event === "pending_unresolved" || (e.event === "broker_response" && e.reason_code === "TRANSPORT_UNKNOWN");
/** The service writes these as refusals, but nothing was turned down: nothing was to be raised, the move waits, or nothing is left to move. None says that a stop rests. */
const NOT_REFUSALS: ReadonlySet<string> = new Set(["STOP_NOT_RAISED", "STOP_MOVE_DEFERRED", "NOT_OPEN"]);
/** A row that only a trade that bought something has: a fill, or an order to protect or to sell what it holds. */
const ofTrade = (e: OrderEvent) => isFill(e) || (e.qty_filled ?? 0) > 0 || ["protected", "protect_missing", "rerested"].includes(e.event) || ["protect", "exit", "flatten"].includes(legOf(e.client_order_id) ?? "");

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

/**
 * The stop's last word. `protected` is written once a trade, and `rerested` only after one was found missing: after a
 * refusal, a later stop is known only from its own rows, the broker's answer to it, or its fill. A stop that was
 * withdrawn or ran out was placed, and nothing here says whether another rests: that is Live's to say. While the newest
 * one sent has no answer, no late word on an older one speaks for it.
 */
function stopOf(events: readonly OrderEvent[]): Bought["stop"] {
  const over = new Set<string>();
  const answeredFor = new Set<string>();
  const seen = new Set<string>();
  let newest: string | null = null;
  let waits: string | null = null;
  const words = events.flatMap((e): ("placed" | "gap" | "no_answer")[] => {
    const cid = e.client_order_id;
    if (e.event === "protect_missing") return ["gap"];
    const mine = cid !== null && legOf(cid) === "protect";
    const known = mine && seen.has(cid);
    if (mine) seen.add(cid);
    if (mine && (e.event === "sent" || noAnswer(e))) {
      if (answeredFor.has(cid) || over.has(cid) || (e.event !== "sent" && known && cid !== newest)) return [];
      waits = newest = cid;
      return ["no_answer"];
    }
    if (mine && waits !== null && cid !== waits) return [];
    const waited = mine && cid === waits;
    if (mine && e.event !== "cancel_requested") {
      answeredFor.add(cid);
      if (waited) waits = null;
    }
    if (e.event === "protected" || e.event === "rerested") return ["placed"];
    // A stop the broker made itself (sent with a stock's buy) carries no id of ours.
    if (cid === null) return isFill(e) ? ["placed"] : [];
    if (!mine) return [];
    if (e.event === "cancel_confirmed" || e.event === "rejected") {
      over.add(cid);
      // Withdrawn or run out: the broker had it, which is the answer it waited for.
      return turnedDown(e) ? ["gap"] : waited ? ["placed"] : [];
    }
    if (neverArrived(e)) return ["gap"];
    const answered = isFill(e) || e.event === "resolved" || e.event === "broker_response";
    return answered && !over.has(cid) ? ["placed"] : [];
  });
  const last = words.at(-1);
  if (last === undefined) return "not_on_file";
  return last === "placed" && words.includes("gap") ? "placed_after_gap" : last;
}

/** Stops are on file, and each one of them has ended: withdrawn, run out, turned down, or never at the broker. */
function stopsEnded(events: readonly OrderEvent[]): boolean {
  const stops = events.filter((e) => legOf(e.client_order_id) === "protect" || e.event === "protected" || e.event === "rerested");
  const ids = [...new Set(stops.map((e) => e.client_order_id))];
  return ids.length > 0 && ids.every((cid) => {
    // The broker's own first stop has no id of ours: a newer one of ours takes its place.
    if (cid === null) return stops.at(-1)!.client_order_id !== null;
    const mine = stops.filter((e) => e.client_order_id === cid);
    const answer = mine.filter((e) => e.event === "resolved").at(-1);
    // One that was missing and rests after all has not ended.
    const missing = mine.findLastIndex((e) => e.event === "protect_missing");
    const back = mine.findLastIndex((e) => e.event === "rerested");
    return mine.some((e) => e.event === "cancel_confirmed" || e.event === "rejected") || missing > back || (answer !== undefined && neverArrived(answer));
  });
}

/** What must be told of a held trade's stop, from the rows up to the end of `day`. Null: nothing, or no word of it. */
function heldStopOf(all: readonly OrderEvent[], day: string, booked: BookedTrade | undefined): HeldStop | null {
  const dayOf = (ts: string) => (Number.isFinite(Date.parse(ts)) ? nyDate(Date.parse(ts)) : day);
  const events = all.filter((e) => dayOf(e.ts) <= day);
  const word = stopOf(events);
  // Missing and placed again on an earlier day only: that is the earlier night's story.
  const ofDay = events.some((e) => dayOf(e.ts) === day && (e.event === "protect_missing" || e.event === "rerested" || (legOf(e.client_order_id) === "protect" && (turnedDown(e) || neverArrived(e)))));
  const gap = word === "gap" || (word === "placed_after_gap" && ofDay);
  // A stop is withdrawn before every sale: once all is sold, only a gap is told. A stop that
  // comes after the last sale, or had not ended by then, says that a part is still held.
  const isSale = (e: OrderEvent) => isFill(e) && legOf(e.client_order_id) !== "entry";
  const lastSale = events.findLastIndex(isSale);
  const stopAfter = lastSale >= 0 && events.slice(lastSale + 1).some((e) => e.event === "sent" || e.event === "protected" || e.event === "rerested" || e.event === "protect_missing");
  const cid = lastSale >= 0 ? events[lastSale]!.client_order_id : null;
  // The stop that sold is the sale itself, and none that rests beside it.
  const beside = events.slice(0, Math.max(lastSale, 0)).filter((e) => e.client_order_id !== null && e.client_order_id !== cid && (legOf(e.client_order_id) === "protect" || e.event === "rerested"));
  const sold = booked !== undefined ? dayOf(booked.closedAt) <= day : lastSale >= 0 && !stopAfter && (beside.length === 0 || stopsEnded(beside));
  if (sold) return gap ? "gap_then_sold" : null;
  if (word === "gap" || word === "no_answer") return word;
  if (stopsEnded(events)) return "ended";
  return gap ? "placed_after_gap" : null;
}

function boughtOf(id: string, events: readonly OrderEvent[], trade: BookedTrade | undefined, trades: ReadState): Bought {
  const fills = events.filter(isBuy);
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
    stop: stopOf(events),
    salesRefused: events.filter((e) => turnedDown(e) && ["exit", "flatten"].includes(legOf(e.client_order_id) ?? "")).length,
  };
}

type Outcome = { kind: "unfilled" | "unsettled" | "absent" | "unanswered" } | { kind: "refused"; by: OrderEvent; buy: boolean };

/** What became of a request that bought nothing. */
function outcomeOf(events: readonly OrderEvent[]): Outcome {
  const orders = events.filter((e) => legOf(e.client_order_id) === "entry");
  const ended = new Set(orders.filter((e) => e.event === "cancel_confirmed" || e.event === "rejected").map((e) => e.client_order_id));
  // The last word on an order whose answer was lost: found at the broker after all, or not there.
  const settled = new Map(orders.filter((e) => e.event === "resolved").map((e) => [e.client_order_id, e.reason_code]));
  const absent = (cid: string | null) => settled.get(cid)?.startsWith("ABSENT") === true;
  if (orders.some((e) => e.event === "sent" && !ended.has(e.client_order_id) && !absent(e.client_order_id))) return { kind: "unsettled" };
  if (orders.some((e) => e.event === "cancel_confirmed" || (e.event === "rejected" && e.reason_code === "BROKER_EXPIRED"))) return { kind: "unfilled" };
  // The service's own answer to the request, where there is one, says every reason; an order's row says the last.
  const own = events.filter((e) => e.event === "rejected" && e.client_order_id === null).at(-1);
  const by = own ?? orders.filter((e) => e.event === "rejected").at(-1);
  if (by) return { kind: "refused", by, buy: orders.length > 0 };
  return { kind: orders.some((e) => absent(e.client_order_id)) ? "absent" : "unanswered" };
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

  const s: EngineStory = { engine, orders: !orders.ok ? "unread" : whole ? "whole" : "part", failed: orders.ok ? null : orders, trades: tradesState, bought: [], unfilled: 0, unsettled: 0, refused: [], notDone: [], absent: 0, unanswered: 0, held: 0, heldStops: { gap: 0, no_answer: 0, ended: 0, placed_after_gap: 0, gap_then_sold: 0 }, heldLook: false, heldClosedSince: 0, earlier: 0 };
  const refused = new Map<string, Refused>();
  const notDone = new Set<string>();
  for (const [id, events] of byIntent) {
    if (booked.has(id) || events.some(isBuy)) {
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
    if (codes.length > 0 && !o.buy && codes.every((c) => NOT_REFUSALS.has(c))) notDone.add(key);
    const g = refused.get(key);
    if (!g) refused.set(key, { key, words: codes.length === 0 ? refusalWords(null) : codes.map(refusalWords).join(" "), fault: codes.length === 0 || codes.some((c) => !NOT_REFUSALS.has(c) && isFault(c)), n: 1, buys: Number(o.buy), first: o.by.ts, last: o.by.ts });
    else Object.assign(g, { n: g.n + 1, buys: g.buys + Number(o.buy), first: o.by.ts < g.first ? o.by.ts : g.first, last: o.by.ts > g.last ? o.by.ts : g.last });
  }
  s.bought.sort((a, b) => (a.at ?? "~").localeCompare(b.at ?? "~"));
  // A fault first: it is the one that says something about the desk.
  s.notDone = [...refused.values()].filter((r) => notDone.has(r.key));
  s.refused = [...refused.values()].filter((r) => !notDone.has(r.key)).sort((a, b) => Number(b.fault) - Number(a.fault) || b.n - a.n);
  const traded = new Set(rows.filter(ofTrade).map((e) => e.intent_id));
  const held = new Set(
    rows.flatMap((e) => {
      const from = intentDay(e.intent_id);
      const at = Date.parse(e.ts);
      return from !== null && from < day && traded.has(e.intent_id) && Number.isFinite(at) && nyDate(at) === day ? [e.intent_id] : [];
    }),
  );
  s.held = held.size;
  for (const id of held) {
    const booked = own.find((x) => x.intentId === id);
    const stop = heldStopOf(rows.filter((e) => e.intent_id === id), day, booked);
    if (stop === null) continue;
    s.heldStops[stop] += 1;
    s.heldLook ||= booked === undefined;
    if (booked !== undefined && stop !== "gap_then_sold") s.heldClosedSince += 1;
  }
  s.earlier = own.filter((x) => {
    const closed = Date.parse(x.closedAt);
    const from = intentDay(x.intentId);
    return from !== null && from < day && Number.isFinite(closed) && nyDate(closed) === day;
  }).length;
  return s;
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

const HELD_STOP: Readonly<Record<HeldStop, string>> = {
  gap: "refused or missing when last on file that night",
  no_answer: "sent, and no answer was on file that night, so it may not have been in place",
  ended: "withdrawn or ran out, and no newer one was on file that night",
  placed_after_gap: "refused or missing for a time, and one was placed after that",
  gap_then_sold: "refused or missing for a time before a sale",
};

/** The trades of an earlier night it worked on, and what must be told of their stops. Silent where the rows are. */
function heldWords(s: EngineStory): string | null {
  if (s.held === 0) return null;
  const told = (Object.keys(HELD_STOP) as HeldStop[]).filter((k) => s.heldStops[k] > 0);
  const stops = told.length === 0 ? null : s.held === 1 ? `Its ${told[0] === "ended" ? "last " : ""}stop was ${HELD_STOP[told[0]!]}.` : `Of their stops: ${told.map((k) => `${s.heldStops[k]} ${s.heldStops[k] === 1 ? "was" : "were"} ${HELD_STOP[k]}`).join("; ")}.`;
  const since = s.heldClosedSince === 0 ? null : s.held === 1 ? "That trade has been closed since." : `${s.heldClosedSince} of them ${s.heldClosedSince === 1 ? "has" : "have"} been closed since.`;
  const look = s.heldLook ? "Live says whether there is a stop now." : null;
  return [`It worked on ${many(s.held, "trade")} bought on an earlier night.`, stops, since, look].filter((x) => x !== null).join(" ");
}

/** The night in a sentence or two. That nothing happened is said only from a whole read, and never why. */
export function summaryOf(s: EngineStory): string {
  const said = [
    s.bought.length > 0 ? `Bought ${s.orders === "whole" ? "" : "at least "}${times(s.bought.length)}.` : null,
    s.unfilled > 0 ? `${many(s.unfilled, "buy order")} ended with nothing bought.` : null,
    s.unsettled > 0 ? `${many(s.unsettled, "buy order")} went out and how it ended is not on file.` : null,
    s.absent > 0 ? `${many(s.absent, "buy order")} did not get through: the broker has no such order.` : null,
    s.refused.length > 0 ? `${many(s.refused.reduce((a, r) => a + r.n, 0), "request was", "requests were")} refused.` : null,
    s.notDone.length > 0 ? `${many(s.notDone.reduce((a, r) => a + r.n, 0), "request")} to move a stop ${s.notDone.length === 1 && s.notDone[0]!.n === 1 ? "was" : "were"} not done when asked.` : null,
  ].filter((x) => x !== null);
  const held = heldWords(s);
  if (said.length > 0) return [...said, held].filter((x) => x !== null).join(" ");
  const none = s.orders === "whole" ? "No buy order is on file. " : "";
  if (held !== null) return `${none}${held}`;
  if (s.unanswered > 0) return none === "" ? "What it did is not known." : `${none}${s.unanswered === 1 ? "1 request is, and this page cannot say what became of it" : `${s.unanswered} requests are, and this page cannot say what became of them`}.`;
  if (s.orders === "whole") return "No order from this night is on file. That alone does not say why: it may have found nothing to buy, or it may not have run.";
  return "What it did is not known.";
}

/** The story of the night the page reports, read after the page's own reads have said which night that is. */
export async function readNightStory(reads: Promise<MorningReads>): Promise<NightStory> {
  const r = await reads;
  const day = sessionOf(morningInput(r).night);
  if (day === null) return { day: null, engines: [] };
  const engines = await Promise.all(r.engines.map(async (e) => engineStory(e, day, await readOrdersBackTo(e, day), r.trades)));
  // Who did something first: a trader with nothing on file never pushes the night's trades down a phone.
  const quiet = (s: EngineStory) => Number(s.orders === "whole" && s.bought.length + s.unfilled + s.unsettled + s.absent + s.refused.length + s.notDone.length + s.held + s.unanswered === 0);
  return { day, engines: engines.sort((a, b) => quiet(a) - quiet(b)) };
}
