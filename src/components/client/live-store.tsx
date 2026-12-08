"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { emptyLive, liveReducer, nextRead, type EngineLive, type LiveAction, type LiveState, type OrdersAnswer, type SnapshotAnswer } from "@/lib/live-store";

// The page's one store of what changes between two draws: each shown engine's order events of today and its
// positions. The rules are the reducer's (lib/live-store.ts); this file holds the state, tells the panels, and carries
// out the reads the reducer asks for.
//
// Readers are told at most once every NOTIFY_MS, after the last change: a burst of events is one update of the page,
// and that update holds the last event of the burst.
//
// One read at a time for the whole store, never two on top of each other, each given up on after READ_TIMEOUT_MS. A
// read that fails takes nothing off the page: what is held stays and is marked as possibly behind. Nothing here is
// awaited by the owner controls or drawn in their place.

/** How often, at most, the panels are told of changes. */
export const NOTIFY_MS = 100;
/** The longest one read is waited for. The console's own read of the api gives up after five seconds. */
const READ_TIMEOUT_MS = 8000;
/** The least time between the end of one read and the start of the next. */
const READ_GAP_MS = 250;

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
  const o = v.orders;
  if (!withOrders) return o === null;
  return isObj(o) && Array.isArray(o.rows) && typeof o.head === "number" && typeof o.startedAt === "number" && typeof o.stamp === "number";
}

function pump(): void {
  if (readTimer !== null || nextRead(state) === null) return;
  readTimer = setTimeout(
    () => {
      readTimer = null;
      void read();
    },
    Math.max(0, lastReadEnd + READ_GAP_MS - Date.now()),
  );
}

async function read(): Promise<void> {
  const next = nextRead(state);
  if (next === null) return;
  const { engine, orders } = next;
  liveDispatch({ kind: "read_started", engine });
  try {
    const res = await fetch(`/api/live/${encodeURIComponent(engine)}${orders ? "" : "?part=snapshot"}`, { cache: "no-store", headers: { accept: "application/json" }, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    const body: unknown = res.ok ? await res.json() : null;
    lastReadEnd = Date.now();
    liveDispatch(isAnswer(body, orders) ? { kind: "read_done", engine, orders: body.orders, snapshot: body.snapshot } : { kind: "read_failed", engine });
  } catch {
    lastReadEnd = Date.now();
    liveDispatch({ kind: "read_failed", engine });
  }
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
