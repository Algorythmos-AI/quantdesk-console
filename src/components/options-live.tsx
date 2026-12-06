import Link from "next/link";
import { ProtectedBadge, ProtectionRecord, TileBadge, TimelineList } from "@/components/desk-parts";
import { OptionsDesk } from "@/components/options-desk";
import { FreshBadge, NotReported, PageTitle, ReadFailed, SafetyPanel, Skipped } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { MAX_ASK_USD, STARTING_CAPITAL_USD } from "@/lib/capital";
import { loadDesk } from "@/lib/desk-data";
import { EXEC_LIMITS } from "@/lib/exec-limits";
import { describeAge, freshnessOf, isStale } from "@/lib/freshness";
import { num, price, usd, words } from "@/lib/format";
import { hero, timeline } from "@/lib/now-state";
import { nyDate } from "@/lib/ny";
import { duration, EXPIRY_RULES, fillsToday, funnel, positionFacts } from "@/lib/options-day";
import { readDecisions, readOrders, readReports } from "@/lib/reads";
import { deskSafety } from "@/lib/safety-input";
import { isNoneYet, snapshotSource, SOURCES } from "@/lib/sources";

const ENGINE = "options_clone";
const ORDER_LIMIT = 500;
/** Execution's heartbeat limit: past it, entries stop. */
const HEARTBEAT_MAX_S = EXEC_LIMITS.heartbeatMaxS;

function Fact({ term, children, testId }: { term: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="border-border rounded-md border p-3" data-testid={testId}>
      <dt className="text-muted-foreground text-xs">{term}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm">{children}</dd>
    </div>
  );
}

const NOT_IN_SNAPSHOT = "Not in snapshot";

/** The Options Clone as a live desk: now, today's decisions, positions, fills, expiry, focus, protection record. */
export async function OptionsLive() {
  const [d, orders, tca] = await Promise.all([loadDesk(), readOrders(ENGINE, ORDER_LIMIT), readReports("tca", ENGINE)]);
  const view = deskSafety(d);
  const r = d.snapshots[ENGINE];
  const snap = r && r.ok ? (r.data.rows[0] ?? null) : null;
  const ef = d.control.ok ? d.control.data.kill.engines[ENGINE] : undefined;
  const killRoot = d.control.ok ? d.control.data.kill.root.state !== null || d.control.data.kill.root.unreadable : null;
  const killEngine = ef ? ef.state !== null || ef.unreadable : null;
  const h = hero({ snapshot: snap, killRoot, killEngine });
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const stale = isStale(f);
  const nowMs = d.now.getTime();
  const today = nyDate(nowMs);
  const decisions = await readDecisions(ENGINE, today);
  const dec = decisions.ok ? decisions.data : null;
  const offCodes = snap ? [...new Set([...snap.state.latches, ...(snap.state.entries_off_codes ?? []), ...(snap.state.disarmed_codes ?? []), ...snap.state.health.codes])] : [];
  const events = orders.ok ? orders.data.rows : [];
  const fun = orders.ok ? funnel(events, today) : null;
  const fills = orders.ok ? fillsToday(events, today) : [];
  const rows = orders.ok ? timeline(events, today) : [];
  // Arming and kill come from the safety tiles: the same words, and the same "in dispute" when control and the snapshot disagree.
  const armTile = view.tiles.find((t) => t.kind === "arm" && (snap ? t.key === `arm-${snap.account_ref}` : true));
  const killTile = view.tiles.find((t) => t.key === `kill-${ENGINE}`);
  const positions = snap ? snap.state.positions.map((p, i) => ({ p, facts: positionFacts(snap.state, i, events, nowMs) })) : [];
  const expiringToday = positions.filter((x) => x.facts.expiry === today);
  const lastEvent = events.length ? events.reduce((a, b) => (a.ts > b.ts ? a : b)).ts : null;
  const tcaToday = tca.ok ? tca.data.rows.flatMap((rep) => rep.days.filter((x) => x.day === today)).at(-1) : undefined;
  const tcaLast = tca.ok ? tca.data.rows.flatMap((rep) => rep.days.map((x) => x.day)).sort().at(-1) ?? null : null;
  const src = snapshotSource(ENGINE);

  return (
    <>
      <PageTitle title="Options Clone">
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone="info">First live engine</Badge>
          {expiringToday.length > 0 ? <a href="#expiry-h" className="no-underline"><Badge tone="warn">Expiry day</Badge></a> : null}
          <FreshBadge f={f} />
        </span>
      </PageTitle>
      <p className="text-muted-foreground text-sm">
        The engine that goes live first: single-leg long options, one contract at a time, on {usd(STARTING_CAPITAL_USD)} of starting capital. Its readiness is on{" "}
        <Link href="/readiness" className="text-primary underline">Readiness</Link>; its limits are on <Link href="/live" className="text-primary underline">Live</Link>.
      </p>

      <Card aria-labelledby="now-h" data-testid="now-state">
        <CardTitle id="now-h">Now</CardTitle>
        <p className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={h.tone} unknown={!snap}>{h.word}</Badge>
          <span className="text-sm">{h.line}</span>
        </p>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <Fact term="Arming" testId="fact-arming">
            <TileBadge tile={armTile} missing="Unknown" />
          </Fact>
          <Fact term="Kill switch" testId="fact-kill">
            <TileBadge tile={killTile} missing="Unknown" />
          </Fact>
          <Fact term="Entries off (latches, pauses, disarms, health codes)" testId="fact-entries-off">
            {!snap ? <Badge tone="neutral" unknown>{NOT_IN_SNAPSHOT}</Badge> : offCodes.length === 0 ? <Badge tone={stale ? "warn" : "good"}>{stale ? "None, but late" : "None"}</Badge> : offCodes.map((c) => <Badge key={c} tone="bad">{c}</Badge>)}
          </Fact>
          <Fact term="Heartbeat" testId="fact-heartbeat">
            {!snap || snap.state.slo.heartbeat_age_s === null ? <Badge tone="neutral" unknown>{NOT_IN_SNAPSHOT}</Badge> : snap.state.slo.heartbeat_age_s <= HEARTBEAT_MAX_S && !stale ? <Badge tone="good">{describeAge(snap.state.slo.heartbeat_age_s)}</Badge> : <Badge tone="bad">{describeAge(snap.state.slo.heartbeat_age_s)}{stale ? ", snapshot late" : `, over ${HEARTBEAT_MAX_S} s`}</Badge>}
          </Fact>
        </dl>
        <p className="text-muted-foreground mt-2 text-xs">Execution&apos;s latches, its own pauses (such as ENTITLEMENT_LOST), the session&apos;s disarm codes and its health codes. The clone&apos;s own reasons for holding entries off (a failed loop, quotes unfit) are not in the snapshot yet.</p>
        {!snap ? <div className="mt-2">{r && !r.ok && !isNoneYet(r) ? <ReadFailed what="Snapshot" r={r} /> : <NotReported what="Snapshot" why={`Nothing has arrived for ${src.what}.`} source={src} last={null} />}</div> : null}
        {r && r.ok ? <Skipped n={r.data.skipped} /> : null}
      </Card>

      <Card aria-labelledby="dec-h" data-testid="decisions">
        <CardTitle id="dec-h">Today&apos;s decisions, New York time</CardTitle>
        {!fun ? (
          <div className="mt-2"><ReadFailed what="Order events" r={orders.ok ? { ok: false, reason: "invalid" } : orders} source={SOURCES.orders} /></div>
        ) : (
          <>
            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="funnel">
              <Fact term="Candidates" testId="fact-candidates">{dec && dec.candidates !== null ? <strong className="tabular-nums">{dec.candidates}</strong> : <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span>}</Fact>
              <Fact term="Signals" testId="fact-signals">{dec && dec.signals !== null ? <strong className="tabular-nums">{dec.signals}</strong> : <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span>}</Fact>
              <Fact term="Intents sent"><strong className="tabular-nums">{fun.intents}</strong></Fact>
              <Fact term="Entries at broker"><strong className="tabular-nums">{fun.entriesSent}</strong></Fact>
              <Fact term="Entries filled"><strong className="tabular-nums">{fun.entriesFilled}</strong></Fact>
              <Fact term="Refusals"><strong className="tabular-nums">{fun.refusals.length}</strong></Fact>
            </dl>
            <p className="text-muted-foreground mt-1 text-xs" data-testid="decisions-source">
              Candidates and signals are the clone&apos;s own decisions; the api does not receive them yet. The rest is execution&apos;s journal.
              {dec ? ` The api counts ${dec.intents} intent${dec.intents === 1 ? "" : "s"}, ${dec.accepted} sent to the broker and ${dec.refused} refused today.` : decisions.ok ? null : " The api's day count could not be read."}
            </p>
            {fun.refusals.length > 0 ? (
              <ul className="mt-3 space-y-2" data-testid="refusals">
                {fun.refusals.map((x) => (
                  <li key={x.id} className="text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      <time className="text-muted-foreground font-mono text-xs tabular-nums">{x.time}</time>
                      <Badge tone="bad">Refused{x.leg ? `, ${x.leg}` : ""}</Badge>
                      {x.code ? <code className="text-xs">{x.code}</code> : null}
                    </span>
                    <span className="mt-0.5 block">{x.words}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {rows.length === 0 ? (
              <div className="mt-3"><NotReported what="Order events today" why="No intent has been sent today." source={SOURCES.orders} last={lastEvent} /></div>
            ) : (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-medium">Every order event today ({rows.length})</summary>
                <TimelineList rows={rows} />
              </details>
            )}
            <Skipped n={orders.ok ? orders.data.skipped : 0} />
          </>
        )}
      </Card>

      <Card aria-labelledby="pos-h" data-testid="positions">
        <CardTitle id="pos-h">Positions</CardTitle>
        {!snap ? (
          <div className="mt-2"><NotReported what="Positions" why="There is no snapshot to read them from." source={src} /></div>
        ) : positions.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">{stale ? "None known: the snapshot is late." : "Flat: no open contract."}</p>
        ) : (
          <ScrollBox label="Options Clone positions">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr><th scope="col" className="p-2">Contract</th><th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Avg</th><th scope="col" className="p-2">At broker</th><th scope="col" className="p-2">Stop</th><th scope="col" className="p-2">In trade</th><th scope="col" className="p-2">Risk to stop</th><th scope="col" className="p-2">Mark</th><th scope="col" className="p-2">Open P&amp;L</th><th scope="col" className="p-2">R now</th></tr>
              </thead>
              <tbody>
                {positions.map(({ p, facts }, i) => (
                  <tr key={`${p.symbol}-${p.occ ?? i}`} className="border-border border-t" data-testid="option-position-row">
                    <th scope="row" className="p-2 font-medium">{p.symbol}{p.occ ? <span className="text-muted-foreground block text-xs">{p.occ}{facts.expiry === today ? " · expires today" : facts.expiry ? ` · expires ${facts.expiry}` : ""}</span> : null}</th>
                    <td className="p-2 tabular-nums">{num(p.qty)}</td>
                    <td className="p-2 tabular-nums">{price(p.avg_price)}</td>
                    <td className="p-2"><ProtectedBadge p={p} stale={stale} /></td>
                    <td className="p-2 tabular-nums">{facts.stop === null ? <span className="text-muted-foreground">not among working orders</span> : price(facts.stop)}</td>
                    <td className="p-2 tabular-nums">{facts.inTradeS === null ? <span className="text-muted-foreground">entry fill not found</span> : duration(facts.inTradeS)}</td>
                    <td className="p-2 tabular-nums">{facts.riskUsd === null ? "—" : `${usd(facts.riskUsd)} (1R)`}</td>
                    <td className="p-2 tabular-nums" data-testid="mark">
                      {p.mark_price === undefined ? <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span> : facts.mark === null ? <span className="text-muted-foreground">no quote used yet</span> : <>{price(facts.mark)}{facts.markAt ? <span className="text-muted-foreground block text-xs">{describeAge(Math.max(0, Math.round((nowMs - Date.parse(facts.markAt)) / 1000)))}</span> : null}</>}
                    </td>
                    <td className="p-2 tabular-nums" data-testid="open-pnl">{facts.openPnlUsd === null ? "—" : `${facts.openPnlUsd < 0 ? "−" : "+"}${usd(Math.abs(facts.openPnlUsd))}`}</td>
                    <td className="p-2 tabular-nums" data-testid="r-now">{facts.rNow === null ? (p.mark_price === undefined ? <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span> : "—") : `${facts.rNow < 0 ? "−" : "+"}${Math.abs(facts.rNow).toFixed(2)} R`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
        <p className="text-muted-foreground mt-2 text-xs">
          Mark is execution&apos;s last quote for the contract (its mid, with the quote&apos;s age); R now is the open P&amp;L at that mark over the risk to the current stop. Expiry-day rules for any contract expiring today: {EXPIRY_RULES.map((x) => `${x.at} ${x.words.toLowerCase().replace(/\.$/, "")}`).join("; ")}.
        </p>
      </Card>

      <Card aria-labelledby="fills-h" data-testid="fills">
        <CardTitle id="fills-h">Fills and execution quality today</CardTitle>
        {!orders.ok ? (
          <div className="mt-2"><ReadFailed what="Fills" r={orders} source={SOURCES.orders} /></div>
        ) : fills.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">No fill today.</p>
        ) : (
          <ScrollBox label="Fills today">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Time</th><th scope="col" className="p-2">Leg</th><th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Avg price</th></tr></thead>
              <tbody>
                {fills.map((x) => (
                  <tr key={x.id} className="border-border border-t" data-testid="fill-row">
                    <td className="p-2 font-mono text-xs tabular-nums">{x.time}</td>
                    <td className="p-2">{x.leg ?? "unknown"}{x.partial ? " (part)" : ""}</td>
                    <td className="p-2 tabular-nums">{num(x.qty)}</td>
                    <td className="p-2 tabular-nums">{price(x.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
        <div className="mt-3">
          {!tca.ok ? (
            <ReadFailed what="Execution quality" r={tca} source={SOURCES.tca} />
          ) : tcaToday ? (
            <ul className="grid gap-1 text-sm sm:grid-cols-2" data-testid="tca-today">
              {Object.entries(tcaToday.values).map(([k, v]) => (
                <li key={k}><span className="text-muted-foreground">{words(k)}</span> <span className="tabular-nums">{v === null ? "not reported" : typeof v === "number" ? num(v, Number.isInteger(v) ? 0 : 3) : words(v)}</span></li>
              ))}
            </ul>
          ) : (
            <NotReported what="Execution quality for today" why="Slippage against arrival and decision, fill rate, time to fill and spread paid come from the session's report." source={SOURCES.tca} last={tcaLast} />
          )}
        </div>
        <p className="text-muted-foreground mt-2 text-xs">The dearest contract the gateway will size today is {usd(MAX_ASK_USD)} ask (see Live).</p>
      </Card>

      {expiringToday.length > 0 ? (
        <section role="alert" aria-labelledby="expiry-h" data-testid="expiry-banner" className="border-warn bg-warn-bg rounded-lg border p-4">
          <h2 id="expiry-h" className="text-warn font-semibold">Expiry day: {expiringToday.length === 1 ? "the contract held expires today" : `${expiringToday.length} contracts held expire today`}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {EXPIRY_RULES.map((x) => (
              <li key={x.at}><strong className="tabular-nums">{x.at} New York</strong>: {x.words}</li>
            ))}
          </ul>
          <p className="text-muted-foreground mt-2 text-xs">Execution applies these itself. On a 13:00 half day each time is three hours earlier.</p>
        </section>
      ) : null}

      <OptionsDesk />
      <ProtectionRecord orders={orders} limit={ORDER_LIMIT} />
      <SafetyPanel view={view} />
    </>
  );
}
