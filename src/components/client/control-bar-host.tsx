"use client";

import { useEffect, useSyncExternalStore, type ComponentProps } from "react";
import { KNOWN_ENGINES } from "@/lib/engines";
import { ControlBar } from "./control-bar";

type Lists = Required<Pick<ComponentProps<typeof ControlBar>, "accounts" | "engines" | "deliveries">>;

// The lists the control bar offers (accounts, engines, deliveries to close), as last read. They are kept outside any
// component so the bar itself never waits for them: it is drawn at once with what is known, and a kill needs none of
// them. Before the first read arrives there is no account, the desk's own engines, and no delivery list.
const EMPTY: Lists = { accounts: [], engines: [...KNOWN_ENGINES], deliveries: null };
let lists: Lists = EMPTY;
let listsKey = JSON.stringify(EMPTY);
const listeners = new Set<() => void>();

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * The owner controls, drawn outside every part of the page that waits for a read or can fail: no pending read, no
 * failed read and no pane that could not be drawn takes them off the page. The lists arrive after (`ControlListsSync`).
 */
export function ControlBarHost() {
  const l = useSyncExternalStore(subscribe, () => lists, () => EMPTY);
  return <ControlBar accounts={l.accounts} engines={l.engines} deliveries={l.deliveries} />;
}

/** Hands the lists of the latest read to the control bar. Draws nothing. */
export function ControlListsSync(next: Lists) {
  const key = JSON.stringify({ accounts: next.accounts, engines: next.engines, deliveries: next.deliveries });
  useEffect(() => {
    if (key === listsKey) return;
    listsKey = key;
    lists = JSON.parse(key) as Lists;
    for (const fn of [...listeners]) fn();
  }, [key]);
  return null;
}
