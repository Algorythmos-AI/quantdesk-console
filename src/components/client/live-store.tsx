"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { emptyLive, liveReducer, restMoved, retryDelayMs, type EngineLive, type LiveAction, type LiveState, type OrdersAnswer, type SnapshotAnswer } from "@/lib/live-store";

// The page's one store of what changes between two draws: each shown engine's order events of today and its
// positions. The rules are the reducer's (lib/live-store.ts); this file holds the state, tells the panels, and carries
// out the reads the reducer asks for.
//
// Readers are told at most once every NOTIFY_MS, after the last change: a burst of events is one update of the page,
// and that update holds the last event of the burst.
//
// One read at a time for the whole store, never two on top of each other, each given up on after READ_TIMEOUT_MS. A
// read between two draws that fails takes nothing off the page: what is held stays and is marked as possibly behind (a
// full draw whose own read failed is the server's answer and is shown as that). Nothing here is
// awaited by the owner controls or drawn in their place.

/** How often, at most, the panels are told of changes. */
export const NOTIFY_MS = 100;
/** The longest one read is waited for. The console's own read of the api gives up after five seconds. */
const READ_TIMEOUT_MS = 8000;
/** The least time between the end of one read and the start of the next. */
const READ_GAP_MS = 250;
/**
 * The least time between the starts of two reads of one engine. Snapshot events can come several a second: however
 * many arrive, an engine is read once now and once more when this has passed, and that last read is after the last
 * event. A change is still on screen within two seconds of its event.
 */
export const ENGINE_READ_EVERY_MS = 1500;

const EMPTY = emptyLive();
let state: LiveState = EMPTY;
/** What the readers have been given. */
let shown: LiveState = EMPTY;
let quiet = false;
let shownQuiet = false;
const listeners = new Set<() => void>();
let notifyTimer: ReturnType<typeof setTimeout> | null = null;
let readTimer: ReturnType<typeof setTimeout> | null = null;
let lastReadEnd = 0;
/** When the last read of each engine was started. */
const lastStart = new Map<string, number>();

function publish() {
  notifyTimer = null;
  if (shown === state && shownQuiet === quiet) return;
  shown = state;
  shownQuiet = quiet;
  for (const fn of [...listeners]) fn();
}

function changed() {
  if (notifyTimer === null) notifyTimer = setTimeout(publish, NOTIFY_MS);
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function liveDispatch(a: LiveAction): void {
  const next = liveReducer(state, a);
  if (next !== state) {
    state = next;
    changed();
  }
  pump();
}

let restChanged: (() => void) | null = null;
/**
 * Who draws the page when a read shows the snapshot changed outside the positions (live-link.tsx). The store keeps
 * the positions and the order events; latches, budgets, working orders and the like are the page's own.
 */
export function onLiveRestChanged(fn: (() => void) | null): void {
  restChanged = fn;
}

/** Whether any panel on the page is kept current by the store. */
export const liveHolds = (): boolean => Object.keys(state.engines).length > 0;

/** Whether the stream has said nothing for longer than it ever should (live-link.tsx judges that). */
export function liveStreamQuiet(v: boolean): void {
  if (quiet === v) return;
  quiet = v;
  changed();
}

type Answer = { orders: OrdersAnswer | null; snapshot: SnapshotAnswer };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function isAnswer(v: unknown, withOrders: boolean): v is Answer {
  if (!isObj(v) || !isObj(v.snapshot) || typeof v.snapshot.stamp !== "number" || typeof v.snapshot.startedAt !== "number") return false;
  if (v.snapshot.rest !== null && typeof v.snapshot.rest !== "string") return false;
  const o = v.orders;
  if (!withOrders) return o === null;
  return isObj(o) && Array.isArray(o.rows) && typeof o.head === "number" && typeof o.startedAt === "number" && typeof o.stamp === "number";
}

/** The engine to read next and when it may be: of those waiting, the one whose turn comes first. Null: none, or a read is under way. */
function nextDue(): { engine: string; orders: boolean; at: number } | null {
  if (state.reading !== null) return null;
  let best: { engine: string; orders: boolean; at: number } | null = null;
  for (const [engine, e] of Object.entries(state.engines)) {
    if (!e.need) continue;
    const at = Math.max(lastReadEnd + READ_GAP_MS, (lastStart.get(engine) ?? -Infinity) + ENGINE_READ_EVERY_MS);
    if (best === null || at < best.at) best = { engine, orders: e.orders !== null, at };
  }
  return best;
}

function pump(): void {
  if (readTimer !== null) return;
  const due = nextDue();
  if (due === null) return;
  readTimer = setTimeout(
    () => {
      readTimer = null;
      void read();
    },
    Math.max(0, due.at - Date.now()),
  );
}

/** A read of `engine` just failed: it is tried again after a wait that doubles, a few times (lib/live-store.ts `retryDelayMs`). */
function retryLater(engine: string): void {
  const e = state.engines[engine];
  const wait = e && e.behind ? retryDelayMs(e.failures) : null;
  if (wait !== null) setTimeout(() => liveDispatch({ kind: "retry", engine }), wait);
}

async function read(): Promise<void> {
  const next = nextDue();
  if (next === null) return;
  // Its turn may have moved while the timer ran (another engine was read first): then wait for it again.
  if (next.at > Date.now()) return pump();
  const { engine, orders } = next;
  lastStart.set(engine, Date.now());
  liveDispatch({ kind: "read_started", engine });
  try {
    const res = await fetch(`/api/live/${encodeURIComponent(engine)}${orders ? "" : "?part=snapshot"}`, { cache: "no-store", headers: { accept: "application/json" }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    const body: unknown = res.ok ? await res.json() : null;
    lastReadEnd = Date.now();
    if (!isAnswer(body, orders)) liveDispatch({ kind: "read_failed", engine });
    else {
      const held = state.engines[engine];
      // The snapshot now says something else outside the positions: that part is the page's, so the page is drawn.
      const moved = held !== undefined && restMoved(held.snapshot, body.snapshot);
      liveDispatch({ kind: "read_done", engine, orders: body.orders, snapshot: body.snapshot });
      if (moved) restChanged?.();
    }
  } catch {
    lastReadEnd = Date.now();
    liveDispatch({ kind: "read_failed", engine });
  }
  retryLater(engine);
}

/** What a server draw hands a panel of one engine. */
export interface Seed {
  engine: string;
  /** Null on a page that shows the engine's positions and not its order events. */
  orders: OrdersAnswer | null;
  snapshot: SnapshotAnswer;
}

// How many panels on the page show each engine. An engine no panel shows is dropped from the store, a moment after
// its last panel left: a page that is only being drawn again keeps what it holds.
const users = new Map<string, number>();

function use(engine: string): () => void {
  users.set(engine, (users.get(engine) ?? 0) + 1);
  return () => {
    const n = (users.get(engine) ?? 1) - 1;
    if (n > 0) return void users.set(engine, n);
    users.delete(engine);
    setTimeout(() => {
      if (!users.has(engine)) liveDispatch({ kind: "drop", engine });
    }, 0);
  };
}

const serverState = () => EMPTY;
const no = () => false;

/**
 * One engine as the store holds it, for a panel that was drawn with `seed`. The seed is the server's answer at this
 * draw: it is put over what the store holds (the reducer keeps whichever is newer), here for this render and, once the
 * panel is on the page, in the store itself. So the server's draw and the browser's first draw are the same, and a
 * panel never shows less than its own draw gave it.
 */
export function useEngineLive(seed: Seed): { live: EngineLive; quiet: boolean } {
  const s = useSyncExternalStore(subscribe, () => shown, serverState);
  const q = useSyncExternalStore(subscribe, () => shownQuiet, no);
  const live = useMemo(() => liveReducer(s, { kind: "seed", ...seed }).engines[seed.engine]!, [s, seed]);
  useEffect(() => use(seed.engine), [seed.engine]);
  useEffect(() => liveDispatch({ kind: "seed", ...seed }), [seed]);
  return { live, quiet: q };
}
