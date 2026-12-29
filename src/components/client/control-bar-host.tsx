"use client";

import { useEffect, useSyncExternalStore, type ComponentProps } from "react";
import { describeAge } from "@/lib/freshness";
import { KNOWN_ENGINES } from "@/lib/engines";
import { ControlBar } from "./control-bar";
import { controlBarShown } from "./control-outcome";
import { NOT_CURRENT_AFTER_S, useAgeS, useOlderThan } from "./currency";

type Lists = Required<Pick<ComponentProps<typeof ControlBar>, "accounts" | "engines" | "deliveries" | "envs">> & Pick<ComponentProps<typeof ControlBar>, "kills">;
/** The lists, and the stamp of the server draw that last confirmed them (lib/stamp.ts); null before any read. */
interface Held {
  lists: Lists;
  stamp: number | null;
}

// The lists the control bar offers (accounts, engines, deliveries to close), as last read. They are kept outside any
// component so the bar itself never waits for them: it is drawn at once with what is known, and a kill needs none of
// them. Before the first read arrives there is no account, the desk's own engines, and no delivery list.
//
// The lists are replaced only when a draw completes, so while a read is pending or the refresh has stalled the bar
// still shows the ones before. Each is kept with the stamp of the draw it came from: the bar counts their age from
// it on the page's shared clock and says when they are older than a page may be (NOT_CURRENT_AFTER_S).
const EMPTY: Held = { lists: { accounts: [], engines: [...KNOWN_ENGINES], deliveries: null, envs: {} }, stamp: null };
let held: Held = EMPTY;
let listsKey = JSON.stringify(EMPTY.lists);
const listeners = new Set<() => void>();

/** Listens to the lists: told whenever a completed draw replaces or confirms them. */
export function subscribeControlLists(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** What the bar holds now. */
export const controlListsNow = (): Held => held;

/**
 * Takes the lists of a completed draw. The stamp moves on with every draw, also when the lists are the same as
 * before: a list that was just read again is confirmed, not old. A draw older than the one held changes nothing.
 */
export function setControlLists(next: Lists, stamp: number): void {
  if (held.stamp !== null && stamp < held.stamp) return;
  const key = JSON.stringify({ accounts: next.accounts, engines: next.engines, deliveries: next.deliveries, envs: next.envs, kills: next.kills });
  if (key === listsKey && stamp === held.stamp) return;
  held = { lists: key === listsKey ? held.lists : (JSON.parse(key) as Lists), stamp };
  listsKey = key;
  for (const fn of [...listeners]) fn();
}

function ListsAge({ stamp }: { stamp: number }) {
  return <>{describeAge(useAgeS(stamp))}</>;
}

/**
 * The owner controls, drawn outside every part of the page that waits for a read or can fail: no pending read, no
 * failed read and no pane that could not be drawn takes them off the page. The lists arrive after (`ControlListsSync`).
 */
export function ControlBarHost() {
  const h = useSyncExternalStore(subscribeControlLists, controlListsNow, () => EMPTY);
  const late = useOlderThan(h.stamp, NOT_CURRENT_AFTER_S);
  // While this bar is on the page it says the answers to the control calls, and the strip at the top does not.
  useEffect(() => controlBarShown(), []);
  return <ControlBar accounts={h.lists.accounts} engines={h.lists.engines} deliveries={h.lists.deliveries} envs={h.lists.envs} kills={h.lists.kills} listsLate={late} listsAge={late && h.stamp !== null ? <ListsAge stamp={h.stamp} /> : null} />;
}

/** Hands the lists of the latest read, with the stamp of its draw, to the control bar. Draws nothing. */
export function ControlListsSync({ stamp, ...next }: Lists & { stamp: number }) {
  const key = JSON.stringify({ accounts: next.accounts, engines: next.engines, deliveries: next.deliveries, envs: next.envs, kills: next.kills });
  useEffect(() => {
    setControlLists(JSON.parse(key) as Lists, stamp);
  }, [key, stamp]);
  return null;
}
