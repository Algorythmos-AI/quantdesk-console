"use client";

import { useEffect, useSyncExternalStore } from "react";
import { CircleDollarSign, CircleHelp, FlaskConical, type LucideIcon } from "lucide-react";
import { envGate, type EnvView } from "@/lib/desk-env";
import { envWords, type Env } from "@/lib/env";
import { cn } from "@/lib/utils";
import { NOT_CURRENT_AFTER_S, useOlderThan } from "./currency";

const LOOK: Record<Env, { cls: string; Icon: LucideIcon }> = {
  paper: { cls: "bg-info-bg text-info border-info", Icon: FlaskConical },
  live: { cls: "bg-muted text-foreground border-border", Icon: CircleDollarSign },
  unknown: { cls: "bg-warn-bg text-warn border-warn", Icon: CircleHelp },
};

// The environment last read, kept outside the component like the strip's own line: the frame is not drawn again
// between pages, and the badge never waits for a read.
let held: { view: EnvView; stamp: number } | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const heldNow = () => held;
const nothing = () => null;

/**
 * The account's environment, in the strip on every page (D-032): `PAPER`, `LIVE` or "Environment unknown", each with
 * its own icon and word, never colour alone (rule 7). Unknown until a read says otherwise, and never drawn as live. A
 * late snapshot, or a draw no longer current, shows the word and "late".
 */
export function EnvBadge({ read, stamp }: { read: Promise<EnvView | null>; stamp: number }) {
  const h = useSyncExternalStore(subscribe, heldNow, nothing);
  useEffect(() => {
    let gone = false;
    const take = (v: EnvView | null) => {
      if (gone || (held !== null && stamp < held.stamp)) return;
      held = { view: v ?? { env: "unknown", late: false }, stamp };
      for (const fn of [...listeners]) fn();
    };
    read.then(take, () => take(null));
    return () => {
      gone = true;
    };
  }, [read, stamp]);
  const old = useOlderThan(h?.stamp ?? null, NOT_CURRENT_AFTER_S);
  const { env, late } = envGate(h?.view ?? null, old);
  const { cls, Icon } = LOOK[env];
  return (
    <span data-testid="desk-env" data-env={env} data-late={late ? "true" : "false"} data-read={h === null ? "false" : "true"} className={cn("rounded-chip inline-flex min-h-8 items-center gap-1.5 border px-2.5 py-1 text-sm font-semibold", cls)}>
      <Icon aria-hidden className="size-4 shrink-0" strokeWidth={3} />
      {/* Before the first answer the environment is not unknown, it is not read yet: said so, in the same look. */}
      {h === null ? "Environment being read" : envWords(env, late)}
    </span>
  );
}
