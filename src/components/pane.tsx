import { Suspense, type ReactNode } from "react";
import { ControlBarHost, ControlListsSync } from "@/components/client/control-bar-host";
import { envByAccount } from "@/lib/desk-env";
import { PaneBoundary } from "@/components/client/pane-boundary";
import { SafetyPanelHost, SafetySync } from "@/components/client/safety-panel";
import { Card, CardTitle } from "@/components/ui/card";
import { deliveryList, type Desk } from "@/lib/desk-data";
import { accountsOf, deskSafety } from "@/lib/safety-input";
import { stampNow } from "@/lib/stamp";

// How a page that reads from the api is put together. The page itself waits for no read: it starts its reads, gives
// them a short head start (`headStart`) and returns its frame, so the title, the owner controls and the safety card's
// frame are on screen whether or not any answer has come. Each part that needs an answer is a `Pane`: it shows "being read" until its own answer arrives, and if
// drawing it throws, on the server or in the browser, only that pane says so. Nothing here can take the controls off
// the page, and no pane waits for another.

/** The reads that had answered by the end of their page's head start, by the promise itself. */
const answered = new WeakMap<Promise<unknown>, { value: unknown }>();

/** How long a page holds its frame back for its reads, at most. */
export const HEAD_START_MS = 150;

/**
 * A short head start for the reads, and never more than that. A desk that answers in a few milliseconds, as it does
 * when it is well, has answered within it, so the page is sent whole: no "being read" on the way. A desk that is slow
 * or silent costs the frame this long and no longer; after it the frame goes out and the panes follow on their own.
 */
export async function headStart(...reads: Promise<unknown>[]): Promise<void> {
  // An answer that is in by the end of the head start is drawn with the frame (`When`), not after it.
  for (const p of reads) {
    void p.then(
      (value) => void answered.set(p, { value }),
      () => undefined,
    );
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled(reads),
    new Promise((done) => {
      timer = setTimeout(done, HEAD_START_MS);
    }),
  ]);
  clearTimeout(timer);
}

/** A part of the page that waits for a read. `data-pending` marks it as still arriving (client/pending.ts). */
export function PanePending({ name }: { name: string }) {
  return (
    <Card role="status" data-pending="" data-testid="pane-pending" data-pane={name}>
      <p className="text-muted-foreground text-sm">
        <strong className="text-foreground">{name}: being read.</strong> Nothing is known from it until it arrives.
      </p>
    </Card>
  );
}

/** One data pane: drawn when its own read is in, on its own, and failing on its own. */
export function Pane({ name, children }: { name: string; children: ReactNode }) {
  return (
    <PaneBoundary name={name} stamp={stampNow()}>
      <Suspense fallback={<PanePending name={name} />}>{children}</Suspense>
    </PaneBoundary>
  );
}

/**
 * A small part inside the frame (a badge in the title, a notice): nothing is shown in its place while it is read. It
 * fails on its own like a pane: if its read is refused or drawing it throws, `name` is said to be unknown in its
 * place, and the rest of the page, the owner controls included, stays.
 */
export function Late({ name, children }: { name: string; children: ReactNode }) {
  return (
    <PaneBoundary name={name} stamp={stampNow()} inline>
      <Suspense fallback={<span hidden data-pending="" />}>{children}</Suspense>
    </PaneBoundary>
  );
}

/**
 * Draws `children` with the answer of `p`: with the frame when the answer was in by the end of the head start,
 * otherwise when it arrives. Inside a `Pane` or `Late`.
 */
export function When<T>({ p, children }: { p: Promise<T>; children: (v: T) => ReactNode }) {
  const hit = answered.get(p);
  return hit ? <>{children(hit.value as T)}</> : <Awaited p={p}>{children}</Awaited>;
}

async function Awaited<T>({ p, children }: { p: Promise<T>; children: (v: T) => ReactNode }) {
  return <>{children(await p)}</>;
}

/** The safety view of a desk, or null when it cannot be worked out: the card then says "not known", and nothing throws. */
function safetyOf(d: Desk) {
  try {
    return deskSafety(d);
  } catch {
    return null;
  }
}

/**
 * The safety card. The card is drawn at once, outside every part of the page that waits or can fail, and is never
 * replaced; what it shows is handed to it when the desk has been read (client/safety-panel.tsx).
 */
/** `compact`: on an engine's own page, the quiet switches are a count and a link to Today, where the full card is. */
export function Safety({ desk, compact = false }: { desk: Promise<Desk>; compact?: boolean }) {
  return (
    <Card aria-labelledby="safety-h" data-testid="safety-card">
      <CardTitle id="safety-h">Safety switches</CardTitle>
      <div className="mt-2">
        <SafetyPanelHost stamp={stampNow()} compact={compact} />
      </div>
      <Late name="Safety switches">
        <When p={desk}>{(d) => <SafetySync view={safetyOf(d)} stamp={stampNow()} />}</When>
      </Late>
    </Card>
  );
}

/** What the owner controls offer, once the desk and the deliveries are read. Started by the page, with its other reads. */
export async function controlLists(desk: Promise<Desk>) {
  const [d, deliveries] = await Promise.all([desk, deliveryList()]);
  // D-032: each account's environment from its latest snapshot, for the arm dialog.
  const envs = envByAccount(Object.values(d.snapshots).flatMap((r) => (r.ok ? r.data.rows : [])));
  return { accounts: accountsOf(d), engines: d.engines, deliveries, envs, kills: d.control.ok ? (d.control.data.killsOnFile ?? null) : null };
}

/**
 * The owner controls. Always drawn, and at once: a kill must not depend on a read that is slow or has just failed.
 * The accounts, engines and deliveries it offers are handed to it when they are read.
 */
export function Controls({ lists }: { lists: ReturnType<typeof controlLists> }) {
  return (
    <div data-testid="controls">
      <ControlBarHost />
      <Late name="The lists of the owner controls">
        <When p={lists}>{(l) => <ControlListsSync accounts={l.accounts} engines={l.engines} deliveries={l.deliveries} envs={l.envs} kills={l.kills} stamp={stampNow()} />}</When>
      </Late>
    </div>
  );
}
