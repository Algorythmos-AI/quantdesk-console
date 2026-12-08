import Link from "next/link";
import { PendingMark } from "@/components/client/pending-mark";
import { ProtectionRecord, TimelineList } from "@/components/desk-parts";
import { Sourced } from "@/components/client/ages";
import { headStart, Late, Pane, Safety, When } from "@/components/pane";
import { FreshBadge, NotReported, PageTitle, ReadFailed, Skipped } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { loadDesk, type Desk } from "@/lib/desk-data";
import { freshnessOf } from "@/lib/freshness";
import { num, price, rMult } from "@/lib/format";
import { hero, ladder, timeline } from "@/lib/now-state";
import { nyDate } from "@/lib/ny";
import { readOrders, readSnapshot } from "@/lib/reads";
import { label } from "@/lib/safety";
import { isNoneYet, snapshotSource, SOURCES } from "@/lib/sources";
import { stampNow } from "@/lib/stamp";

const ORDER_LIMIT = 500;

type Orders = Awaited<ReturnType<typeof readOrders>>;

/** Everything the engine's panes read, worked out once the desk and the order events are in. */
async function engineView(engine: string, nextPhase: string | undefined, desk: Promise<Desk>, ordersRead: Promise<Orders>) {
  const [d, orders] = await Promise.all([desk, ordersRead]);
  // An engine the control state does not list is not in the desk's reads: ask for its snapshot directly, so "none" is
  // the api's answer and never an assumption.
  const r = d.snapshots[engine] ?? (await readSnapshot(engine));
  const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
  const killRoot = d.control.ok ? d.control.data.kill.root.state !== null || d.control.data.kill.root.unreadable : null;
  const ef = d.control.ok ? d.control.data.kill.engines[engine] : undefined;
  const killEngine = ef ? ef.state !== null || ef.unreadable : null;
  const h = hero({ snapshot: snap, killRoot, killEngine });
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const today = nyDate(d.now.getTime());
  const rows = orders.ok ? timeline(orders.data.rows, today) : [];
  const dormant =
    nextPhase !== undefined &&
    d.control.ok &&
    !(engine in d.control.data.kill.engines) &&
    isNoneYet(r) &&
    orders.ok &&
    orders.data.rows.length === 0 &&
    orders.data.skipped === 0;
  return { orders, r, snap, h, f, rows, dormant };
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
  const view = engineView(engine, nextPhase, desk, readOrders(engine, ORDER_LIMIT));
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

      <Pane name="Today, New York time">
        <When p={view}>
          {({ dormant, orders, rows }) =>
            dormant ? null : (
              <Card aria-labelledby="day-h">
                <CardTitle id="day-h">Today, New York time</CardTitle>
                {!orders.ok ? (
                  <div className="mt-2"><ReadFailed what="Order events" r={orders} source={SOURCES.orders} /></div>
                ) : rows.length === 0 ? (
                  <p className="text-muted-foreground mt-2 text-sm">No order event today.</p>
                ) : (
                  <TimelineList rows={rows} />
                )}
                {orders.ok ? <Skipped n={orders.data.skipped} /> : null}
              </Card>
            )
          }
        </When>
      </Pane>

      <Pane name="Positions in R">
        <When p={view}>
          {({ dormant, snap, f }) =>
            dormant ? null : (
              <Card aria-labelledby="ladder-h">
                <CardTitle id="ladder-h">Positions in R</CardTitle>
                {!snap ? (
                  <div className="mt-2"><NotReported what="Positions" why="There is no snapshot to read them from." source={src} /></div>
                ) : snap.state.positions.length === 0 ? (
                  <p className="text-muted-foreground mt-2 text-sm">No open position.</p>
                ) : (
                  snap.state.positions.map((p, i) => {
                    const l = f.state === "late" || f.state === "stopped" ? null : ladder(snap.state, i);
                    return (
                      <div key={`${p.symbol}-${p.occ ?? i}`} className="mt-3" data-testid="ladder">
                        <p className="text-sm font-medium">{p.symbol}{p.occ ? ` ${p.occ}` : ""} · qty {num(p.qty)}</p>
                        {l ? (
                          <ScrollBox label={`${p.symbol} levels in R`}>
                            <table className="w-full text-left text-sm">
                              <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Level</th><th scope="col" className="p-2">Price</th><th scope="col" className="p-2">R</th></tr></thead>
                              <tbody>
                                {l.rungs.map((g) => (
                                  <tr key={g.key} className="border-border border-t"><td className="p-2"><Badge tone={g.tone}>{g.label}</Badge></td><td className="p-2 tabular-nums">{price(g.price)}</td><td className="p-2 tabular-nums">{rMult(g.r, 0)}</td></tr>
                                ))}
                              </tbody>
                            </table>
                          </ScrollBox>
                        ) : (
                          <p className="text-muted-foreground text-sm">No ladder: {f.state === "late" || f.state === "stopped" ? "the snapshot is late." : "its resting stop is not among the working orders, so its risk is not known."}</p>
                        )}
                      </div>
                    );
                  })
                )}
              </Card>
            )
          }
        </When>
      </Pane>

      <Pane name="Protection record">
        <When p={view}>{({ dormant, orders }) => (dormant ? null : <ProtectionRecord orders={orders} limit={ORDER_LIMIT} />)}</When>
      </Pane>
      {extra}
      {/* The calm page of an engine that is not deployed carries no switches, so whether the card is drawn is itself read. */}
      <Late name="Safety switches">
        <When p={view}>{({ dormant }) => (dormant ? null : <Safety desk={desk} />)}</When>
      </Late>
    </>
  );
}
