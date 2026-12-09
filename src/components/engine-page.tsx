import Link from "next/link";
import { PendingMark } from "@/components/client/pending-mark";
import { LiveLadders, LiveToday } from "@/components/client/live-panels";
import { ProtectionRecord } from "@/components/desk-parts";
import { Sourced } from "@/components/client/ages";
import { headStart, Late, Pane, Safety, When } from "@/components/pane";
import { FreshBadge, PageTitle, ReadFailed, Skipped } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { loadDesk, type Desk } from "@/lib/desk-data";
import { freshnessOf } from "@/lib/freshness";
import { startOrders, type StartedOrders } from "@/lib/live-read";
import { ordersAnswer, snapshotAnswer } from "@/lib/live-view";
import { hero } from "@/lib/now-state";
import { nyDate } from "@/lib/ny";
import { readSnapshot } from "@/lib/reads";
import { label } from "@/lib/safety";
import { isNoneYet, snapshotSource } from "@/lib/sources";
import { stampNow } from "@/lib/stamp";

/** Everything the engine's panes read, worked out once the desk and the order events are in. */
async function engineView(engine: string, nextPhase: string | undefined, desk: Promise<Desk>, ordersRead: Promise<StartedOrders>) {
  const [d, { orders, startedAt }] = await Promise.all([desk, ordersRead]);
  // An engine the control state does not list is not in the desk's reads: ask for its snapshot directly, so "none" is
  // the api's answer and never an assumption.
  const listed = d.snapshots[engine];
  // Each read is placed by when it was itself begun (lib/live-store.ts): the desk's snapshots, or this one.
  const snapStartedAt = listed ? d.snapshotsStartedAt : Date.now();
  const r = listed ?? (await readSnapshot(engine));
  const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
  const killRoot = d.control.ok ? d.control.data.kill.root.state !== null || d.control.data.kill.root.unreadable : null;
  const ef = d.control.ok ? d.control.data.kill.engines[engine] : undefined;
  const killEngine = ef ? ef.state !== null || ef.unreadable : null;
  const h = hero({ snapshot: snap, killRoot, killEngine });
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  // What the panels that are kept current between two draws start from (client/live-panels.tsx): one object, so the
  // page carries it once however many panels read it.
  const nowMs = d.now.getTime();
  const seed = { engine, orders: ordersAnswer(orders, startedAt, stampNow(), nyDate(nowMs)), snapshot: snapshotAnswer(r, orders.ok ? orders.data.rows : [], nowMs, snapStartedAt, stampNow()) };
  const dormant =
    nextPhase !== undefined &&
    d.control.ok &&
    !(engine in d.control.data.kill.engines) &&
    isNoneYet(r) &&
    orders.ok &&
    orders.data.rows.length === 0 &&
    orders.data.skipped === 0;
  return { orders, r, snap, h, f, seed, dormant };
}

/**
 * One engine's page: what it is doing now, how fresh that is, its day, its positions in R, and its protection record.
 *
 * `nextPhase` marks an engine that is not deployed in this phase. Its page is calm (no alarm for data that is not
 * expected) only while the api confirms there is nothing to show: control does not list the engine, the snapshot read
 * answers "none" and no order event exists. Anything else draws the full page with its real states (#707).
 *
 * Waits for no read: the reads are started and, after a short head start, the frame is returned; each pane arrives
 * with its own answer.
 */
export async function EnginePage({ engine, extra, nextPhase }: { engine: string; extra?: React.ReactNode; nextPhase?: string }) {
  const desk = loadDesk();
  const view = engineView(engine, nextPhase, desk, startOrders(engine));
  const src = snapshotSource(engine);
  await headStart(view, desk);
  return (
    <>
      <PageTitle title={label(engine)}>
        <span className="flex flex-wrap items-center gap-2">
          {nextPhase ? <Badge tone="neutral">Next phase</Badge> : null}
          <Late name="Freshness">
            <When p={view}>{({ dormant, f }) => (dormant ? null : <FreshBadge f={f} />)}</When>
          </Late>
        </span>
      </PageTitle>
      <Pane name="Now">
        <When p={view}>
          {({ dormant, h, f, r }) =>
            dormant ? (
              <Card aria-labelledby="next-h" data-testid="next-phase">
                <CardTitle id="next-h">Not deployed in this phase</CardTitle>
                <p className="mt-2 text-sm">{nextPhase}</p>
                <p className="text-muted-foreground mt-2 text-sm">
                  Nothing is expected from it yet, so nothing here is a fault: the api lists no kill file, no snapshot and no order event for it. If any of those
                  arrives, this page shows the engine in full. Phase status is on <Link href="/readiness" className="text-primary underline">Readiness<PendingMark /></Link>.
                </p>
              </Card>
            ) : (
              <Card aria-labelledby="now-h" data-testid="now-state">
                <CardTitle id="now-h">Now</CardTitle>
                <p className="mt-2 flex flex-wrap items-center gap-2">
                  <Sourced f={f} stamp={stampNow()}>
                    <Badge tone={h.tone} unknown={h.word === "No snapshot yet"}>{h.word}</Badge>
                    <span className="text-sm">{h.line}</span>
                  </Sourced>
                </p>
                {r && !r.ok ? <div className="mt-2"><ReadFailed what="Snapshot" r={r} source={src} /></div> : null}
                {r && r.ok ? <Skipped n={r.data.skipped} /> : null}
              </Card>
            )
          }
        </When>
      </Pane>

      {/* These two are kept current between two draws: an order event is put in its place, the positions are read again. */}
      <Pane name="Today, New York time">
        <When p={view}>{({ dormant, seed }) => (dormant ? null : <LiveToday seed={seed} />)}</When>
      </Pane>

      <Pane name="Positions in R">
        <When p={view}>{({ dormant, seed }) => (dormant ? null : <LiveLadders seed={seed} />)}</When>
      </Pane>

      <Pane name="Protection record">
        <When p={view}>{({ dormant, orders }) => (dormant ? null : <ProtectionRecord orders={orders} />)}</When>
      </Pane>
      {extra}
      {/* The calm page of an engine that is not deployed carries no switches, so whether the card is drawn is itself read. */}
      <Late name="Safety switches">
        <When p={view}>{({ dormant }) => (dormant ? null : <Safety desk={desk} />)}</When>
      </Late>
    </>
  );
}
