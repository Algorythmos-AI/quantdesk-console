import { CURSOR } from "./cursor";
import type { Ladder } from "./now-state";
import type { PositionFacts } from "./options-day";
import type { OrderFacts } from "./types";

export type { OrderFacts };

// The live layer's state, as a pure reducer: an engine's order events of the day and its positions, seeded from the
// server's draw and kept current from the stream between two draws. Nothing here touches the network or a clock: the
// browser part (components/client/live-store.tsx) feeds it and carries out the reads it asks for.
//
// Orders. The relay hands over each order event's checked fields, so one that follows straight on from the last is
// put in place. The cursor's order number is the event's id in the api's journal, across all engines: a number that
// does not follow on (an event the relay dropped, a reconnect that missed some) is a gap, and a gap is never filled by
// guessing: the engine is read again. A row put in place from the stream stays "unconfirmed" until a read carries it.
//
// Positions. They come from the engine's snapshot, and the stream's snapshot event is only a notice (the document it
// carries has neither the age nor the stale flag the api works out when it is read): the engine is read again through
// the console (GET /api/live/<engine>).
//
// The server is the truth. Every answer of the server (a full draw or one of these reads) replaces what is held when
// it is newer than what is held; an unconfirmed row survives it only when the answer was asked for before the row
// arrived and did not reach it, so could not have carried it.

/** One row of an engine's list: the event and its id in the api's journal. */
export type LiveOrder = OrderFacts & { id: number };

/** Why a read failed: the reason every page words (lib/failure-words.ts) and the api's code, when it sent one. */
export interface Fail {
  reason: string;
  code: string | null;
}

/** An engine's order events as one server read gave them. */
export interface OrdersAnswer {
  /** Today's rows, New York time. Any order. Empty when the read failed. */
  rows: LiveOrder[];
  /** Rows the read could not use. */
  skipped: number;
  /** True when the read stopped at its cap with older events left unread. */
  older: boolean;
  /** How many events the read took in. */
  read: number;
  /** The highest id the read saw for this engine, 0 when it saw none: every row at or under it is in `rows` or is not of today. */
  head: number;
  /** The time of the newest event the read saw, of any day; null when it saw none. */
  lastTs: string | null;
  /** The day the rows are of (New York). */
  today: string;
  /** The console's clock when the read was started. */
  startedAt: number;
  /** The console's clock when the answer was drawn: the stamp its age is counted from. */
  stamp: number;
  fail: Fail | null;
}

/** The labels a page drew, sorted, and their mark: a live panel uses them only while the snapshot's mark is the same. */
export interface AccountLabels {
  names: string[];
  mark: string;
}

/** One position as the panels draw it: figures worked out by the console's server, with no broker id. */
export interface PositionView {
  key: string;
  /**
   * Which account's row holds it: its place in the engine's accounts, sorted (`accountsOf`). Two accounts can hold
   * the same contract. A place and not the label: what the browser is handed for the live layer names no account.
   */
  account: number;
  symbol: string;
  occ: string | null;
  assetClass: string;
  qty: number;
  avgPrice: number | null;
  protectedAtBroker: boolean;
  /** How many stop orders the snapshot names for it. */
  stops: number;
  /** False when the snapshot has no mark field at all for this position. */
  hasMark: boolean;
  markAgeS: number | null;
  facts: PositionFacts;
  ladder: Ladder | null;
}

/** An engine's snapshot as one server read gave it. */
export interface SnapshotAnswer {
  /** Null when the api holds no snapshot, or the read failed. */
  /**
   * `accounts`: how many accounts the engine's rows are of; a page names each position's when there is more than one.
   * `accountsMark`: a mark of which accounts (live-view.ts `accountsMarkOf`), never their labels.
   */
  view: { ageS: number; stale: boolean; accounts: number; accountsMark: string; positions: PositionView[] } | null;
  /**
   * A mark of what the snapshot says of the engine outside its positions (arming, kill state, budgets, latches, codes,
   * working orders, whether it is stale): two answers whose marks differ say something different there. Null when
   * there is no view.
   */
  rest: string | null;
  skipped: number;
  /** The console's clock when the read was started. */
  startedAt: number;
  /** The console's clock when the answer was drawn. */
  stamp: number;
  fail: Fail | null;
}

export interface EngineLive {
  /** Null for an engine whose page shows no list of order events (only its positions): order events are then not its concern. */
  orders: OrdersAnswer | null;
  /** Ids of rows that came from the stream and that no read has carried yet, with the console's clock when the relay sent each. */
  unconfirmed: Record<number, number>;
  snapshot: SnapshotAnswer | null;
  /** The engine has to be read again. */
  need: boolean;
  /** A read that was needed failed: what is held may be missing events until the next answer. */
  behind: boolean;
  /** How many reads of it have failed in a row. A failed read is tried again a few times (retryDelayMs). */
  failures: number;
}

export interface Cursor {
  o: number;
  s: number;
}

export interface LiveState {
  /** The cursor of the last event taken from the stream; null before the first. */
  cursor: Cursor | null;
  engines: Record<string, EngineLive>;
  /** The console's clock when its relay sent the newest event the store has taken; 0 before the first. */
  heard: number;
  /** How many events in a row were numbered at or below the cursor. */
  low: number;
  /** The engine being read, if any: one read at a time for the whole store. */
  reading: string | null;
  counts: { applied: number; duplicates: number; gaps: number; reads: number; restarts: number };
}

export const emptyLive = (): LiveState => ({ cursor: null, engines: {}, heard: 0, low: 0, reading: null, counts: { applied: 0, duplicates: 0, gaps: 0, reads: 0, restarts: 0 } });

/**
 * An event numbered at or below the cursor is one already seen, sent again: it changes nothing. But a stream whose
 * numbering really went back (the api's journal put back from a copy) would then be old news for ever. So this many
 * such events in a row, or one this far below the cursor, are taken as a stream that started over: its numbering is
 * followed from there and every engine is read again. Taking an honest replay for a restart costs one read.
 */
export const RESTART_AFTER = 3;
export const RESTART_FAR_BELOW = 1000;

/** How long after its n-th failure in a row a read is tried again; null when it is left to the page's next draw. */
export function retryDelayMs(failures: number): number | null {
  return failures >= 1 && failures <= 3 ? 1000 * 2 ** (failures - 1) : null;
}

export type StreamEvent =
  | { type: "order"; cursor: Cursor; engine: string; seen: number; order: LiveOrder | null }
  | { type: "snapshot"; cursor: Cursor; seen: number }
  /** The relay did not send an event on (it did not fit its contract, or was too large). `cursor`: where the stream had got to, when the event said. */
  | { type: "gap"; cursor: Cursor | null; seen: number };

export type LiveAction =
  | { kind: "seed"; engine: string; orders: OrdersAnswer | null; snapshot: SnapshotAnswer }
  | { kind: "drop"; engine: string }
  | { kind: "event"; event: StreamEvent }
  | { kind: "up"; seen: number }
  | { kind: "retry"; engine: string }
  | { kind: "read_started"; engine: string }
  | { kind: "read_done"; engine: string; orders: OrdersAnswer | null; snapshot: SnapshotAnswer }
  | { kind: "read_failed"; engine: string };

const byId = (a: LiveOrder, b: LiveOrder) => a.id - b.id;
const blank = (): EngineLive => ({ orders: null, unconfirmed: {}, snapshot: null, need: false, behind: false, failures: 0 });

/** A server answer put over what is held, with the unconfirmed rows it could not have carried kept. */
function takeOrders(e: EngineLive, a: OrdersAnswer): EngineLive {
  const held = e.orders;
  // An answer asked for before the one held was: older, so it changes nothing.
  if (held !== null && a.startedAt < held.startedAt) return e;
  if (a.fail !== null) return { ...e, orders: a, unconfirmed: {} };
  const inAnswer = new Set(a.rows.map((r) => r.id));
  const unconfirmed: Record<number, number> = {};
  const kept: LiveOrder[] = [];
  for (const r of held?.rows ?? []) {
    const seen = e.unconfirmed[r.id];
    if (seen === undefined || inAnswer.has(r.id)) continue;
    // The read began before the relay sent this row, and did not reach it: it could not have carried it.
    if (seen >= a.startedAt && r.id > a.head) {
      kept.push(r);
      unconfirmed[r.id] = seen;
    }
  }
  const lastTs = kept.reduce<string | null>((t, r) => (t !== null && t > r.ts ? t : r.ts), a.lastTs);
  return { ...e, orders: { ...a, rows: [...a.rows, ...kept].sort(byId), lastTs }, unconfirmed };
}

function takeSnapshot(e: EngineLive, a: SnapshotAnswer): EngineLive {
  return e.snapshot !== null && a.startedAt < e.snapshot.startedAt ? e : { ...e, snapshot: a };
}

function every(s: LiveState, f: (e: EngineLive) => EngineLive): LiveState {
  const engines: Record<string, EngineLive> = {};
  for (const [name, e] of Object.entries(s.engines)) engines[name] = f(e);
  return { ...s, engines };
}

const bump = (s: LiveState, k: keyof LiveState["counts"]): LiveState => ({ ...s, counts: { ...s.counts, [k]: s.counts[k] + 1 } });
const needAll = (s: LiveState): LiveState => every(s, (e) => (e.need ? e : { ...e, need: true }));
/**
 * A read just failed: the engines still waiting for theirs are known to need one and have none, so they are marked
 * as possibly behind now, not one read's wait at a time. Each is still read in its turn, and its answer clears it.
 */
const waitingBehind = (s: LiveState): LiveState => every(s, (e) => (e.need && !e.behind ? { ...e, behind: true } : e));
/** Every engine whose order events are shown is read again; one that shows only positions has no use for them. */
const needLists = (s: LiveState): LiveState => every(s, (e) => (e.need || e.orders === null ? e : { ...e, need: true }));

export function liveReducer(s: LiveState, a: LiveAction): LiveState {
  switch (a.kind) {
    case "seed": {
      const known = s.engines[a.engine];
      const held = known ?? blank();
      const e = takeSnapshot(a.orders === null ? held : takeOrders(held, a.orders), a.snapshot);
      // An engine the store did not hold could not be marked by the events that passed while its page was arriving:
      // if one was sent after this draw's reads began, the draw may not have it, and the engine is read.
      // The same holds for an engine held without its order events (a page that shows only its positions), when a
      // draw now brings them: the order events that passed meanwhile were not its concern.
      const joins = known === undefined ? s.heard >= Math.min(a.snapshot.startedAt, a.orders?.startedAt ?? Infinity) : known.orders === null && a.orders !== null && s.heard >= a.orders.startedAt;
      const missed = joins;
      // A full draw newer than what is held is an answer in full: nothing is "behind" it. The draw already held, put
      // over the store again (every panel does that at each render), says nothing new and clears nothing.
      const newer = known === undefined || known.snapshot === null || a.snapshot.startedAt > known.snapshot.startedAt;
      return { ...s, engines: { ...s.engines, [a.engine]: { ...e, behind: newer ? false : e.behind, failures: newer ? 0 : e.failures, need: e.need || missed } } };
    }
    case "read_done": {
      const held = s.engines[a.engine];
      const reading = s.reading === a.engine ? null : s.reading;
      if (!held) return { ...s, reading };
      // A read of this kind that failed takes nothing away: what is held stays, marked as possibly behind. When what
      // is held is itself a failed read (the draw said "could not be read", or the api has nothing yet), there is
      // nothing to keep and nothing to be behind: the newer answer is taken as it is.
      const keepList = a.orders !== null && a.orders.fail !== null && held.orders !== null && held.orders.fail === null;
      const e = a.orders === null ? { ...held, behind: false } : keepList ? { ...held, behind: true } : { ...takeOrders(held, a.orders), behind: false };
      const e1 = a.snapshot.fail !== null && e.snapshot !== null && e.snapshot.fail === null ? { ...e, behind: true } : takeSnapshot(e, a.snapshot);
      const e2 = { ...e1, failures: e1.behind ? held.failures + 1 : 0 };
      const next = { ...s, reading, engines: { ...s.engines, [a.engine]: e2 } };
      return e2.behind ? waitingBehind(next) : next;
    }
    case "read_failed": {
      const held = s.engines[a.engine];
      const reading = s.reading === a.engine ? null : s.reading;
      return waitingBehind(held ? { ...s, reading, engines: { ...s.engines, [a.engine]: { ...held, behind: true, failures: held.failures + 1 } } } : { ...s, reading });
    }
    case "drop": {
      if (!(a.engine in s.engines)) return s;
      const engines = { ...s.engines };
      delete engines[a.engine];
      return { ...s, engines };
    }
    case "up":
      // The stream has said a word after saying none: its first ever, or its first after being down. Whatever passed
      // before that word was told to no one, so every engine held is read; and an engine whose panel joins later,
      // drawn from reads begun before the word, is read when it joins (the "seed" case, by `heard`).
      return needAll({ ...s, heard: Math.max(s.heard, a.seen) });
    case "retry": {
      const e = s.engines[a.engine];
      // Only what is still behind: an answer or a newer draw since the failure has already done the retry's work.
      return e && e.behind && !e.need ? { ...s, engines: { ...s.engines, [a.engine]: { ...e, need: true } } } : s;
    }
    case "read_started": {
      const e = s.engines[a.engine];
      if (!e || s.reading !== null) return s;
      // What is being read is no longer waiting; an event that arrives during the read marks it again (a trailing read).
      return { ...bump(s, "reads"), reading: a.engine, engines: { ...s.engines, [a.engine]: { ...e, need: false } } };
    }
    case "event": {
      const ev = a.event;
      const last = s.cursor;
      const heard = Math.max(s.heard, ev.seen);
      if (ev.type === "gap") {
        // Something was not sent on, and what it was is not known here: every engine is read. The cursor moves on to
        // the dropped event's when it said one (never back), so the event after it follows on and is put in place.
        const c = ev.cursor;
        const cursor = c === null ? last : last === null ? { ...c } : { o: Math.max(last.o, c.o), s: Math.max(last.s, c.s) };
        return needAll({ ...bump(s, "gaps"), heard, cursor });
      }
      if (last !== null) {
        const [n, at] = ev.type === "snapshot" ? [ev.cursor.s, last.s] : [ev.cursor.o, last.o];
        if (n <= at) {
          // Seen already, unless the numbering itself went back (RESTART_AFTER): then it is followed from here.
          // A list held from before reaches past the new numbering: its head is brought down to it, so the events that
          // follow on are put in place and not taken for rows the list already has.
          if (s.low + 1 >= RESTART_AFTER || at - n > RESTART_FAR_BELOW) {
            const lowered = every(s, (e) => (e.orders !== null && e.orders.head > ev.cursor.o ? { ...e, orders: { ...e.orders, head: ev.cursor.o } } : e));
            return needAll({ ...bump(lowered, "restarts"), heard, low: 0, cursor: { ...ev.cursor } });
          }
          return { ...bump(s, "duplicates"), low: s.low + 1 };
        }
      }
      if (ev.type === "snapshot") return needAll({ ...s, heard, low: 0, cursor: { o: Math.max(last?.o ?? 0, ev.cursor.o), s: ev.cursor.s } });
      const next = { ...s, heard, low: 0, cursor: { o: ev.cursor.o, s: Math.max(last?.s ?? 0, ev.cursor.s) } };
      // The first event of a stream has nothing to follow on from, and one that skips a number is a gap: both are read.
      if (last === null || ev.cursor.o !== last.o + 1) return needLists(bump(next, "gaps"));
      const e = next.engines[ev.engine];
      if (!e || e.orders === null) return next; // an engine this page does not show, or shows without its order events
      const mark = (): LiveState => ({ ...next, engines: { ...next.engines, [ev.engine]: { ...e, need: true } } });
      // It follows on, but its fields did not come with it or there is no list to put it in: the engine is read instead.
      if (ev.order === null || ev.order.id !== ev.cursor.o || ev.order.engine !== ev.engine) return mark();
      if (e.orders.fail !== null) return mark();
      if (ev.order.id <= e.orders.head) return bump(next, "duplicates");
      // A row above the head with this number is one from before the stream started over: the event takes its place.
      const id = ev.order.id;
      const placed: EngineLive = {
        ...e,
        orders: { ...e.orders, rows: [...e.orders.rows.filter((r) => r.id !== id), ev.order].sort(byId), lastTs: e.orders.lastTs !== null && e.orders.lastTs > ev.order.ts ? e.orders.lastTs : ev.order.ts },
        unconfirmed: { ...e.unconfirmed, [ev.order.id]: ev.seen },
      };
      return { ...bump(next, "applied"), engines: { ...next.engines, [ev.engine]: placed } };
    }
  }
}

/**
 * Whether a read between two draws shows that the snapshot says something else outside its positions than what is
 * held (`rest`): that part is drawn by the page, so the page is then drawn again. From no snapshot to one, and from
 * one to none, are changes. A read that failed says nothing of the snapshot, and an answer older than what is held
 * is not taken at all.
 */
export function restMoved(held: SnapshotAnswer | null, got: SnapshotAnswer): boolean {
  if (got.fail !== null) return false;
  if (held === null) return got.rest !== null;
  if (got.startedAt < held.startedAt) return false;
  return got.rest !== held.rest;
}

/** The engine to read now, if any: none while a read is under way. `orders`: whether its order events are wanted with its snapshot. */
export function nextRead(s: LiveState): { engine: string; orders: boolean } | null {
  if (s.reading !== null) return null;
  for (const [engine, e] of Object.entries(s.engines)) if (e.need) return { engine, orders: e.orders !== null };
  return null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One event of the console's own stream (`/api/stream`) as the store takes it, or null when it is not one. */
export function parseStreamEvent(type: string, lastEventId: string, data: string): StreamEvent | null {
  const m = CURSOR.exec(lastEventId);
  if (type !== "snapshot" && type !== "order" && type !== "gap") return null;
  let d: unknown;
  try {
    d = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObj(d)) return null;
  const seen = typeof d.seen === "number" && Number.isFinite(d.seen) ? d.seen : 0;
  if (type === "gap") return { type, cursor: m ? { o: Number(m[1]), s: Number(m[2]) } : null, seen };
  if (!m) return null;
  const cursor = { o: Number(m[1]), s: Number(m[2]) };
  if (type === "snapshot") return { type, cursor, seen };
  if (typeof d.engine !== "string") return null;
  const o = d.order;
  const order = isObj(o) && typeof o.intent_id === "string" && typeof o.event === "string" && typeof o.seq === "number" && typeof o.ts === "string" ? ({ ...(o as OrderFacts), id: cursor.o } as LiveOrder) : null;
  return { type, cursor, engine: d.engine, seen, order };
}
