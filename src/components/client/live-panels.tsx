"use client";

import type { ReactNode } from "react";
import { NotReported, ReadFailed, Skipped } from "@/components/notices";
import { ProtectedWord, TimelineList } from "@/components/order-parts";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import type { ApiResult } from "@/lib/api";
import { MAX_ASK_USD } from "@/lib/capital";
import { freshnessOf, isStale, MARK_OLD_AFTER_S, staleReason } from "@/lib/freshness";
import { num, price, rMult, usd, words } from "@/lib/format";
import type { AccountLabels, EngineLive } from "@/lib/live-store";
import { timeline } from "@/lib/now-state";
import { fillsToday, funnel } from "@/lib/options-day";
import { snapshotSource, SOURCES } from "@/lib/sources";
import type { Counted, DecisionsView, Report } from "@/lib/types";
import { LiveAge, LiveDuration, MarkFigure, Sourced } from "./ages";
import { NOT_CURRENT_AFTER_S, useOlderThan } from "./currency";
import { useEngineLive, type Seed } from "./live-store";
import { Explain } from "@/components/ui/explain";

// The panels that are kept current between two draws: an engine's order events of today and its positions. Each is
// drawn by the server with its page, from what that draw read (`seed`), and from then on from the page's live store
// (live-store.tsx): an order event is put in its place when it arrives, and the positions are read again when the
// stream says the snapshot changed. They are the same panels with the same words as before; only where their rows
// come from has changed.

const NOT_IN_SNAPSHOT = "Not in snapshot";

const failed = (f: { reason: string; code: string | null }) => ({ ok: false as const, reason: f.reason, code: f.code });

/**
 * Whether a panel's rows may be behind what the api holds: a read that was needed failed, nothing has confirmed them
 * for longer than a page may go without a draw, or the stream that keeps them current has gone silent (they are then
 * only as new as the page's last draw).
 */
function useLate(live: EngineLive, stamp: number, quiet: boolean): boolean {
  const old = useOlderThan(stamp, NOT_CURRENT_AFTER_S);
  return old || live.behind || quiet;
}

/** Under a panel's rows: when they were read, counting on the page's one clock; and, when they may be behind, that they are and why. */
function LiveNote({ stamp, late, quiet, what }: { stamp: number; late: boolean; quiet: boolean; what: string }) {
  return (
    <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-xs" data-testid="live-note" data-late={late ? "" : undefined} data-quiet={quiet ? "" : undefined}>
      {late ? <Badge tone="warn">Late</Badge> : null}
      <span>
        {what} read <LiveAge ageS={0} stamp={stamp} />.
        {quiet ? " Live updates are not arriving, so this changes only when the page is read again." : late ? " This may be behind: nothing newer has been read." : ""}
      </span>
    </p>
  );
}

/** Rows that may be behind are dimmed, like every figure whose source has passed its limit. */
function Rows({ late, children }: { late: boolean; children: ReactNode }) {
  return <div data-live-rows={late ? "late" : "current"} className={late ? "opacity-60" : undefined}>{children}</div>;
}

function Older({ n }: { n: number }) {
  return (
    <p data-testid="older-not-shown" className="text-warn text-xs">
      Only the newest {num(n)} order events were read: older ones of today are not shown.
    </p>
  );
}

/** An engine's page: every order event of today. */
export function LiveToday({ seed }: { seed: Seed }) {
  const { live, quiet } = useEngineLive(seed);
  const o = live.orders!;
  const late = useLate(live, o.stamp, quiet);
  const rows = timeline(o.rows, o.today);
  return (
    <Card aria-labelledby="day-h" data-testid="today">
      <CardTitle id="day-h">Today, New York time</CardTitle>
      {o.fail ? (
        <div className="mt-2"><ReadFailed what="Order events" r={failed(o.fail)} source={SOURCES.orders} /></div>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">No order event today.</p>
      ) : (
        <Rows late={late}><TimelineList rows={rows} /></Rows>
      )}
      {o.fail ? null : <Skipped n={o.skipped} />}
      {o.older ? <Older n={o.read} /> : null}
      {o.fail ? null : <LiveNote stamp={o.stamp} late={late} quiet={quiet} what="Order events" />}
    </Card>
  );
}

/** An engine's page: each position's levels in R. */
/**
 * The account a position is of, by its place in the engine's sorted accounts. The labels are the page's, from its own
 * draw, and are used only while the live snapshot is of the same accounts (the same mark); otherwise the place is said
 * ("account 2 of 2"), until the page is drawn again (a change of accounts changes the snapshot's mark).
 */
// Accounts are named when an engine reports more than one, or when a row was skipped: a position is then never left
// without its account beside an account that is "Not known".
function accountName(labels: AccountLabels, view: { accounts: number; accountsMark: string }, place: number): string {
  return labels.mark === view.accountsMark && labels.names[place] !== undefined ? labels.names[place]! : `account ${place + 1} of ${view.accounts}`;
}

export function LiveLadders({ seed, accounts }: { seed: Seed; accounts: AccountLabels }) {
  const { live, quiet } = useEngineLive(seed);
  const s = live.snapshot!;
  const late = useLate(live, s.stamp, quiet);
  const src = snapshotSource(seed.engine);
  const snap = s.view;
  const f = freshnessOf({ ageS: snap ? snap.ageS : null, stale: snap?.stale });
  return (
    <Card aria-labelledby="ladder-h" data-testid="ladders">
      <CardTitle id="ladder-h">Positions in R</CardTitle>
      {!snap ? (
        <div className="mt-2"><NotReported what="Positions" why="There is no snapshot to read them from." source={src} /></div>
      ) : snap.positions.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">No open position.</p>
      ) : (
        <Rows late={late}>
          {snap.positions.map((p) => {
            const l = isStale(f) ? null : p.ladder;
            return (
              <div key={p.key} className="mt-3" data-testid="ladder">
                <p className="text-sm font-medium">{p.symbol}{p.occ ? ` ${p.occ}` : ""} · qty {num(p.qty)}{(snap.accounts > 1 || s.skipped > 0) ? ` · ${accountName(accounts, snap, p.account)}` : ""}</p>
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
                  <p className="text-muted-foreground text-sm">No ladder: {isStale(f) ? `${staleReason(f)}.` : "its resting stop is not among the working orders, so its risk is not known."}</p>
                )}
              </div>
            );
          })}
        </Rows>
      )}
      {snap ? <LiveNote stamp={s.stamp} late={late} quiet={quiet} what="Positions" /> : null}
    </Card>
  );
}

/** The Live page: one engine's positions, inside its card. */
export function LivePositionRows({ seed, name, accounts }: { seed: Seed; name: string; accounts: AccountLabels }) {
  const { live, quiet } = useEngineLive(seed);
  const s = live.snapshot!;
  const late = useLate(live, s.stamp, quiet);
  const snap = s.view;
  const f = freshnessOf({ ageS: snap ? snap.ageS : null, stale: snap?.stale });
  const stale = isStale(f);
  return (
    <div data-testid="live-positions">
      <h3 className="mb-1 text-sm font-semibold">Positions</h3>
      {!snap ? (
        <NotReported what="Positions" why="The api holds no snapshot to read them from now." source={snapshotSource(seed.engine)} />
      ) : snap.positions.length === 0 ? (
        <p className="text-muted-foreground text-sm"><Sourced f={f} stamp={s.stamp}>{stale ? `None known (${staleReason(f)}).` : "None."}</Sourced></p>
      ) : (
        <Rows late={late}>
          <ScrollBox label={`${name} positions`}>
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr><th scope="col" className="p-2">Position</th>{(snap.accounts > 1 || s.skipped > 0) ? <th scope="col" className="p-2">Account</th> : null}<th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Avg price</th><th scope="col" className="p-2">Protected at broker</th></tr>
              </thead>
              <tbody>
                {snap.positions.map((p) => (
                  <tr key={p.key} className="border-border border-t" data-testid="position-row" data-position-account={accountName(accounts, snap, p.account)}>
                    <td className="p-2">{p.symbol}{p.occ ? ` ${p.occ}` : ""}</td>
                    {(snap.accounts > 1 || s.skipped > 0) ? <td className="p-2 font-mono text-xs">{accountName(accounts, snap, p.account)}</td> : null}
                    <td className="p-2 tabular-nums">{num(p.qty)}</td>
                    <td className="p-2 tabular-nums">{price(p.avgPrice)}</td>
                    <td className="p-2">
                      <Sourced f={f} stamp={s.stamp}><ProtectedWord on={p.protectedAtBroker} stops={p.stops} stale={stale} ageUnknown={f.state === "unknown"} /></Sourced>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        </Rows>
      )}
      {snap ? <LiveNote stamp={s.stamp} late={late} quiet={quiet} what="Positions" /> : null}
    </div>
  );
}

function Fact({ term, children, testId }: { term: string; children: ReactNode; testId?: string }) {
  return (
    <div className="border-border bg-inset rounded-card min-w-0 border p-3" data-testid={testId}>
      <dt className="eyebrow">{term}</dt>
      {/* A count is drawn as a figure; words (not in snapshot) stay at reading size, never a zero. */}
      <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm [&>strong]:font-mono [&>strong]:text-2xl [&>strong]:leading-8 [&>strong]:tracking-tight">{children}</dd>
    </div>
  );
}

/** The Options Clone: today's decisions, counted from the order events, and every order event of today. */
export function LiveDecisions({ seed, decisions }: { seed: Seed; decisions: ApiResult<DecisionsView> }) {
  const { live, quiet } = useEngineLive(seed);
  const o = live.orders!;
  const late = useLate(live, o.stamp, quiet);
  const dec = decisions.ok ? decisions.data : null;
  const fun = o.fail ? null : funnel(o.rows, o.today);
  const rows = o.fail ? [] : timeline(o.rows, o.today);
  return (
    <Card aria-labelledby="dec-h" data-testid="decisions">
      <CardTitle id="dec-h">Today&apos;s decisions, New York time</CardTitle>
      {!fun ? (
        <div className="mt-2"><ReadFailed what="Order events" r={failed(o.fail ?? { reason: "invalid", code: null })} source={SOURCES.orders} /></div>
      ) : (
        <>
          <Rows late={late}>
            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="funnel">
              <Fact term="Candidates" testId="fact-candidates">{dec && dec.candidates !== null ? <strong className="tabular-nums">{dec.candidates}</strong> : <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span>}</Fact>
              <Fact term="Signals" testId="fact-signals">{dec && dec.signals !== null ? <strong className="tabular-nums">{dec.signals}</strong> : <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span>}</Fact>
              <Fact term="Intents sent"><strong className="tabular-nums">{fun.intents}</strong></Fact>
              <Fact term="Entries at broker"><strong className="tabular-nums">{fun.entriesSent}</strong></Fact>
              <Fact term="Entries filled"><strong className="tabular-nums">{fun.entriesFilled}</strong></Fact>
              <Fact term="Refusals"><strong className="tabular-nums">{fun.refusals.length}</strong></Fact>
            </dl>
          </Rows>
          <p className="text-muted-foreground mt-1 text-xs" data-testid="decisions-source">
            {dec ? `The api counts ${dec.intents} intent${dec.intents === 1 ? "" : "s"}, ${dec.accepted} sent to the broker and ${dec.refused} refused today.` : decisions.ok ? null : "The api's day count could not be read."}
          </p>
          <Explain className="mt-1" summary="Where these counts come from">
            <p className="text-muted-foreground text-xs">
              Candidates and signals are the clone&apos;s own decisions; the api does not receive them yet. The rest is execution&apos;s journal. At the planned starting capital the dearest contract the gateway sizes is {usd(MAX_ASK_USD)} ask (see Live).
            </p>
          </Explain>
          {fun.refusals.length > 0 ? (
            <ul className="mt-3 space-y-2" data-testid="refusals">
              {fun.refusals.map((x) => (
                <li key={x.id} className="text-sm">
                  <span className="flex flex-wrap items-center gap-2">
                    <time className="text-muted-foreground font-mono text-xs tabular-nums">{x.time}</time>
                    <Badge tone="bad">Refused{x.leg ? `, ${x.leg}` : ""}</Badge>
                    {x.fault ? <span data-testid="refusal-fault"><Badge tone="warn">Fault</Badge></span> : null}
                    {x.nightLimit ? <span data-testid="refusal-night-limit"><Badge tone="info">Refused by your limit</Badge></span> : null}
                    {x.codes.map((c) => (
                      <code key={c} className="text-xs" data-testid="refusal-code">{c}</code>
                    ))}
                  </span>
                  {/* The reason in a few words; how it was worked out is behind Explain. */}
                  {x.words.includes(": ") ? (
                    <>
                      <span className="mt-0.5 block">{x.words.slice(0, x.words.indexOf(": "))}.</span>
                      <Explain summary="Why it was refused">
                        <span className="text-muted-foreground block text-xs">{x.words}</span>
                      </Explain>
                    </>
                  ) : (
                    <span className="mt-0.5 block">{x.words}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {rows.length === 0 ? (
            <div className="mt-3"><NotReported what="Order events today" why="No intent has been sent today." source={SOURCES.orders} last={o.lastTs} /></div>
          ) : (
            <Explain className="mt-3" summary={`Every order event today (${rows.length})`}>
              <Rows late={late}><TimelineList rows={rows} /></Rows>
            </Explain>
          )}
          <Skipped n={o.skipped} />
          {o.older ? <Older n={o.read} /> : null}
          <LiveNote stamp={o.stamp} late={late} quiet={quiet} what="Order events" />
        </>
      )}
    </Card>
  );
}

/** The Options Clone: the contracts held, with their stops, marks and R. */
export function LivePositions({ seed, accounts }: { seed: Seed; accounts: AccountLabels }) {
  const { live, quiet } = useEngineLive(seed);
  const s = live.snapshot!;
  const late = useLate(live, s.stamp, quiet);
  const snap = s.view;
  const f = freshnessOf({ ageS: snap ? snap.ageS : null, stale: snap?.stale });
  const stale = isStale(f);
  const today = live.orders!.today;
  const src = snapshotSource(seed.engine);
  return (
    <Card aria-labelledby="pos-h" data-testid="positions">
      <CardTitle id="pos-h">Positions</CardTitle>
      {!snap ? (
        <div className="mt-2"><NotReported what="Positions" why="There is no snapshot to read them from." source={src} /></div>
      ) : snap.positions.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm"><Sourced f={f} stamp={s.stamp}>{stale ? `None known: ${staleReason(f)}.` : "Flat: no open contract."}</Sourced></p>
      ) : (
        <Rows late={late}>
          <ScrollBox label="Options Clone positions">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr><th scope="col" className="p-2">Contract</th><th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Avg</th><th scope="col" className="p-2">At broker</th><th scope="col" className="p-2">Stop</th><th scope="col" className="p-2">In trade</th><th scope="col" className="p-2">Risk to stop</th><th scope="col" className="p-2">Mark</th><th scope="col" className="p-2">Open P&amp;L</th><th scope="col" className="p-2">R now</th></tr>
              </thead>
              <tbody>
                {snap.positions.map(({ facts, markAgeS, ...p }) => (
                  <tr key={p.key} className="border-border border-t" data-testid="option-position-row" data-position-account={accountName(accounts, snap, p.account)}>
                    <th scope="row" className="p-2 font-medium">{p.symbol}{p.occ ? <span className="text-muted-foreground block text-xs">{p.occ}{facts.expiry === today ? " · expires today" : facts.expiry ? ` · expires ${facts.expiry}` : ""}</span> : null}{(snap.accounts > 1 || s.skipped > 0) ? <span className="text-muted-foreground block font-mono text-xs">{accountName(accounts, snap, p.account)}</span> : null}</th>
                    <td className="p-2 tabular-nums">{num(p.qty)}</td>
                    <td className="p-2 tabular-nums">{price(p.avgPrice)}</td>
                    <td className="p-2"><Sourced f={f} stamp={s.stamp}><ProtectedWord on={p.protectedAtBroker} stops={p.stops} stale={stale} ageUnknown={f.state === "unknown"} /></Sourced></td>
                    <td className="p-2 tabular-nums">{facts.stop === null ? <span className="text-muted-foreground">not among working orders</span> : price(facts.stop)}</td>
                    <td className="p-2 tabular-nums">{facts.inTradeS === null ? <span className="text-muted-foreground">entry fill not found</span> : <LiveDuration s={facts.inTradeS} stamp={s.stamp} />}</td>
                    <td className="p-2 tabular-nums">{facts.riskUsd === null ? "—" : `${usd(facts.riskUsd)} (1R)`}</td>
                    <td className="p-2 tabular-nums" data-testid="mark">
                      {!p.hasMark ? <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span> : facts.mark === null ? <span className="text-muted-foreground">no quote used yet</span> : <MarkFigure markAgeS={markAgeS} snapshot={f} rowsLate={late} showAge stamp={s.stamp}>{price(facts.mark)}</MarkFigure>}
                    </td>
                    <td className="p-2 tabular-nums" data-testid="open-pnl">{facts.openPnlUsd === null ? "—" : <MarkFigure markAgeS={markAgeS} snapshot={f} rowsLate={late} stamp={s.stamp}>{`${facts.openPnlUsd < 0 ? "−" : "+"}${usd(Math.abs(facts.openPnlUsd))}`}</MarkFigure>}</td>
                    <td className="p-2 tabular-nums" data-testid="r-now">{facts.rNow === null ? (!p.hasMark ? <span className="text-muted-foreground">{NOT_IN_SNAPSHOT}</span> : "—") : <MarkFigure markAgeS={markAgeS} snapshot={f} rowsLate={late} stamp={s.stamp}>{`${facts.rNow < 0 ? "−" : "+"}${Math.abs(facts.rNow).toFixed(2)} R`}</MarkFigure>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        </Rows>
      )}
      <Explain className="mt-2" summary="How mark, P&amp;L and R are read">
        <p className="text-muted-foreground text-xs">
          Mark is execution&apos;s last quote for the contract (its mid, with the quote&apos;s age); R now is the open P&amp;L at that mark over the risk to the current stop. A mark from a late snapshot, one older than {MARK_OLD_AFTER_S} s, or one shown while live updates are not arriving, is dimmed and labelled &quot;old mark&quot;, and so are the open P&amp;L and R worked out from it: they are not current figures.
        </p>
      </Explain>
      {snap ? <LiveNote stamp={s.stamp} late={late} quiet={quiet} what="Positions" /> : null}
    </Card>
  );
}

/** The Options Clone: today's fills, and the session report's execution quality (which a draw reads). */
export function LiveFills({ seed, tca }: { seed: Seed; tca: ApiResult<Counted<Report>> }) {
  const { live, quiet } = useEngineLive(seed);
  const o = live.orders!;
  const late = useLate(live, o.stamp, quiet);
  const today = o.today;
  const fills = o.fail ? [] : fillsToday(o.rows, today);
  const tcaToday = tca.ok ? tca.data.rows.flatMap((rep) => rep.days.filter((x) => x.day === today)).at(-1) : undefined;
  const tcaLast = tca.ok ? tca.data.rows.flatMap((rep) => rep.days.map((x) => x.day)).sort().at(-1) ?? null : null;
  return (
    <Card aria-labelledby="fills-h" data-testid="fills">
      <CardTitle id="fills-h">Fills and execution quality today</CardTitle>
      {o.fail ? (
        <div className="mt-2"><ReadFailed what="Fills" r={failed(o.fail)} source={SOURCES.orders} /></div>
      ) : fills.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">No fill today.</p>
      ) : (
        <Rows late={late}>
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
        </Rows>
      )}
      {o.fail ? null : <LiveNote stamp={o.stamp} late={late} quiet={quiet} what="Fills" />}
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
          <NotReported what="Execution quality for today" why="Slippage against arrival and decision, fill rate, time to fill and spread paid come from the session's report." source={SOURCES.tca} last={tcaLast} brief />
        )}
      </div>
    </Card>
  );
}
