import { Countdown, Sourced, SourcedBlock } from "@/components/client/ages";
import { LivePositionRows } from "@/components/client/live-panels";
import { ArmLimits, ArmNote, ArmWord } from "@/components/desk-parts";
import { controlLists, Controls, headStart, Pane, Safety, When } from "@/components/pane";
import { AccountsSkipped, FreshBadge, NotReported, PageTitle, ReadFailed, StatusBadge, statusTone } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Explain } from "@/components/ui/explain";
import { Stat } from "@/components/ui/stat";
import { Cpu, Info, Scale, ShieldCheck } from "lucide-react";
import { loadDesk, type Desk } from "@/lib/desk-data";
import { butStale, freshnessOf, isStale, staleReason } from "@/lib/freshness";
import { accountLabels, snapshotAnswer } from "@/lib/live-view";
import { num, price, usd, words } from "@/lib/format";
import { checkReading } from "@/lib/health";
import { controlFreshness, label } from "@/lib/safety";
import { DAY_ONE_CONTRACTS, EQUITY_FRACTION, MAX_ASK_USD, MAX_ENTRY_USD, STARTING_CAPITAL_USD } from "@/lib/capital";
import { SLO_ROWS, sloVerdict } from "@/lib/slo";
import { snapshotSource, SOURCES } from "@/lib/sources";
import { accountLine, accountRows } from "@/lib/snapshot-rows";
import { stampNow } from "@/lib/stamp";
import type { SnapshotRow } from "@/lib/types";
import { NyTime } from "@/components/ny-time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Live" };

/**
 * The engine's budget as a figure and a meter. A budget of zero is a real cap the owner may set, and is said as one:
 * it has no share to draw, so it gets the same sentence under the figure and no bar.
 */
function Budget({ s }: { s: SnapshotRow }) {
  const b = s.state;
  const text = `Used ${usd(b.used_usd)} of ${usd(b.budget_usd)}; ${usd(b.left_usd)} left`;
  // Zero on a row that is not armed is not a cap: no budget is in force, and that is what is said.
  const zero = b.armed ? text : "No budget in force: execution reports this engine not armed.";
  return <Stat label="Budget used" value={usd(b.used_usd)} sub={b.budget_usd > 0 ? undefined : zero} meter={b.budget_usd > 0 ? { value: b.used_usd, max: b.budget_usd, text } : undefined} />;
}

/** Waits for no read: the reads are started and, after a short head start, the frame is returned; each pane arrives with its own answer (components/pane.tsx). */
export default async function LivePage() {
  const desk = loadDesk();
  const lists = controlLists(desk);
  await headStart(desk, lists);
  return (
    <>
      <PageTitle title="Live" />
      <Safety desk={desk} />
      {/* Always drawn, and at once: a kill must not depend on a read that is slow or has just failed. */}
      <Controls lists={lists} />

      {/* Each data panel is drawn on its own: one that is slow or throws says so in its place, and the safety card and the controls above stay. */}
      <Pane name="Arming and dollar limits">
        <When p={desk}>{(d) => <Limits d={d} />}</When>
      </Pane>

      <Card aria-labelledby="cap-h" data-testid="capital-note">
        <CardTitle id="cap-h" icon={Info}>What the planned {usd(STARTING_CAPITAL_USD)} of starting capital means</CardTitle>
        <Explain className="mt-2" summary="How the starting capital limits a trade">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Day one is {DAY_ONE_CONTRACTS} contract, armed for one session.</li>
          <li>One entry may commit at most {Math.round(EQUITY_FRACTION * 100)}% of equity: {usd(MAX_ENTRY_USD)}. One contract is 100 × its ask, so the gateway sizes a contract only when its ask is <strong>{usd(MAX_ASK_USD)} or less</strong>; a dearer one is refused with SIZE_ZERO.</li>
          <li>Under US$2,000 of equity the broker gives 1x buying power and no shorting.</li>
        </ul>
        <p className="text-muted-foreground mt-2 text-xs">These figures are constants in the console (<code>src/lib/capital.ts</code>), not read from the gateway. They follow review finding C8, which waits on the owner&apos;s limits and on whether the {Math.round(EQUITY_FRACTION * 100)}% fraction stays.</p>
        </Explain>
      </Card>

      {/* Which engines there are is itself read; then each engine is a pane of its own. */}
      <Pane name="Engines">
        <When p={desk}>
          {(d) =>
            d.engines.map((e) => (
              <Pane key={e} name={label(e)}>
                <When p={desk}>{(x) => <EngineCard d={x} e={e} />}</When>
              </Pane>
            ))
          }
        </When>
      </Pane>

      <Pane name="Live account check">
        <When p={desk}>{(d) => <Reconcile d={d} />}</When>
      </Pane>
    </>
  );
}

function Limits({ d }: { d: Desk }) {
  const arm = d.control.ok ? d.control.data.arms : [];
  // The arming is the control document's answer, and that document has an age of its own: past its limit "Armed" (or
  // "Not armed") is an old answer, said as the safety card says it, and it turns late in the browser too when no new
  // draw arrives.
  const cf = d.control.ok ? controlFreshness(d.control.data.as_of, d.now) : null;
  const armWord = (word: string, tone: "info" | "neutral") => <ArmWord word={word} tone={tone} cf={cf} />;
  return (
    <Card aria-labelledby="limits-h">
      <CardTitle id="limits-h" icon={ShieldCheck}>Arming and dollar limits</CardTitle>
      {!d.control.ok ? <div className="mt-2"><ReadFailed what="Arming" r={d.control} /></div> : null}
      {d.control.ok && arm.length === 0 ? <div className="mt-2"><NotReported what="Arming" why="The api lists no account to arm." /></div> : null}
      {arm.map((a) => {
        const live = a.armed && a.record !== null && Date.parse(a.record.expires_at) > d.now.getTime();
        return (
          <div key={a.account_ref} className="mt-2 text-sm" data-testid={`limits-${a.account_ref}`}>
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {a.account_ref}
              {live && a.record ? <>{armWord("Armed", "info")}<span className="font-normal">until <NyTime iso={a.record.expires_at} />, <Countdown iso={a.record.expires_at} drawnAtMs={d.now.getTime()} stamp={stampNow()} /></span></> : armWord("Not armed", "neutral")}
            </p>
            <ArmNote cf={cf} />
            {a.record ? (
              <>
                {!live ? <p className="text-muted-foreground mt-1 text-xs">The last arming record, shown for reference: it is not in force.</p> : null}
                <ArmLimits rec={a.record} />
              </>
            ) : (
              <p className="text-muted-foreground mt-1">No arming record yet: the owner sets every dollar limit when arming (the Arm form has no default figure).</p>
            )}
          </div>
        );
      })}
    </Card>
  );
}

function EngineCard({ d, e }: { d: Desk; e: string }) {
  const r = d.snapshots[e];
  // Every account's row, each in its own block named by its account; the positions of them all in one list.
  const acc = accountRows(r);
  // Kept current between two draws: read again when the stream says the snapshot changed (client/live-panels.tsx).
  const positions = r && r.ok && acc.rows.length > 0 ? <LivePositionRows seed={{ engine: e, orders: null, snapshot: snapshotAnswer(r, [], d.now.getTime(), d.snapshotsStartedAt, stampNow()) }} name={label(e)} accounts={accountLabels(acc.rows)} /> : null;
  return (
    <Card aria-labelledby={`eng-${e}`} data-testid={`engine-${e}`}>
      <CardTitle id={`eng-${e}`} icon={Cpu}>{label(e)}</CardTitle>
      {!r || !r.ok ? (
        <div className="mt-2"><ReadFailed what={`${label(e)} snapshot`} r={r ?? { ok: false, reason: "unavailable" }} source={snapshotSource(e)} /></div>
      ) : acc.rows.length === 0 && acc.skipped === 0 ? (
        <div className="mt-2"><NotReported what={`${label(e)} snapshot`} why="The api holds no snapshot for it." source={snapshotSource(e)} last={null} /></div>
      ) : (
        <>
          {acc.rows.map((snap) => (
            <div key={snap.account_ref} data-account={snap.account_ref} className={acc.rows.length > 1 ? "border-border mt-3 rounded-md border p-3" : undefined}>
              {acc.rows.length > 1 ? <h3 className="font-semibold">{accountLine(e, snap, acc.rows)}</h3> : null}
              {/* One account: its positions where they always were. More: one list for them all, below the accounts. */}
              <EnginePanel snap={snap} positions={acc.rows.length === 1 ? positions : null} />
            </div>
          ))}
          {acc.skipped > 0 ? <div className="mt-2"><AccountsSkipped engine={e} n={acc.skipped} /></div> : null}
          {acc.rows.length > 1 ? <div className="mt-4">{positions}</div> : null}
        </>
      )}
    </Card>
  );
}

function Reconcile({ d }: { d: Desk }) {
  const exec = d.health.ok ? d.health.data.services.find((s) => s.service === "execution") : undefined;
  const reconcile = exec ? checkReading(exec, "reconcile") : null;
  return (
    <Card aria-labelledby="rec-h">
      <CardTitle id="rec-h" icon={Scale}>Live account check</CardTitle>
      {/* Named for what it is: execution's running check. The end-of-day check is another one, and this card never stands in for it. */}
      <p className="text-muted-foreground mt-1 text-xs">Execution&apos;s running check of its journal against the broker. The end-of-day check is separate and is not shown here.</p>
      {!d.health.ok ? (
        <div className="mt-2"><ReadFailed what="Live account check" r={d.health} source={SOURCES.reconcile} /></div>
      ) : !exec ? (
        <div className="mt-2"><NotReported what="Live account check" why="The execution service has not reported." source={SOURCES.reconcile} /></div>
      ) : !reconcile || reconcile.kind === "missing" ? (
        <div className="mt-2"><NotReported what="Live account check" why="Execution's heartbeat does not carry this check." source={SOURCES.reconcile} /></div>
      ) : reconcile.kind === "unknown" ? (
        // Execution itself is not ok (STALE, CONTRACT_MISMATCH, down): its last reconcile answer is not current (rule 7).
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="reconcile-unknown">
          <Badge tone="warn" unknown>{reconcile.words}</Badge>
          <span className="text-muted-foreground text-xs">last said {reconcile.last.status === "ok" ? "OK" : reconcile.last.status}{reconcile.last.code ? `, code ${reconcile.last.code}` : ""}</span>
        </p>
      ) : (
        <p className="mt-2 text-sm"><StatusBadge s={reconcile.status} /> {reconcile.code ? <span>Code {reconcile.code}.</span> : null}</p>
      )}
    </Card>
  );
}

/** One account's row of an engine's snapshot: freshness, health, budget, latches, working orders and service levels. */
function EnginePanel({ snap, positions }: { snap: SnapshotRow; positions: React.ReactNode }) {
  const s = snap.state;
  const f = freshnessOf({ ageS: snap.age_s, stale: snap.stale });
  const stale = isStale(f);
  return (
    <div className="mt-2 space-y-4">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <FreshBadge f={f} />
        {/* The row's own health is its snapshot's answer: from a late row it is an old one, never a plain OK (rule 7). */}
        <span className="inline-flex" data-testid="engine-health">
          {stale ? (
            <Badge tone={s.health.status === "ok" ? "warn" : statusTone(s.health.status)} unknown={f.state === "unknown"}>{s.health.status === "ok" ? "OK" : s.health.status === "degraded" ? "Degraded" : "Down"}, {butStale(f)}</Badge>
          ) : (
            <Sourced f={f} stamp={stampNow()}><StatusBadge s={s.health.status} /></Sourced>
          )}
        </span>
        {s.health.codes.length ? <span className="text-muted-foreground">Codes: {s.health.codes.join(", ")}</span> : null}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {/* The budget left goes late with its row, as Today's figures do (rule 7). */}
        <SourcedBlock f={f} stamp={stampNow()}><Budget s={snap} /></SourcedBlock>
        <div className="bg-inset border-border rounded-card border p-3">
          <p className="eyebrow">Latches</p>
          <p className="mt-2 text-sm">
            {s.latches.length ? <Badge tone="bad" size="md">{s.latches.join(", ")}</Badge> : <Sourced f={f} stamp={stampNow()}><Badge tone={stale ? "warn" : "good"} size="md">{stale ? `None, ${butStale(f)}` : "None"}</Badge></Sourced>}
          </p>
        </div>
      </div>

      {positions}

      <div>
        <h3 className="mb-1 text-sm font-semibold">Working orders</h3>
        {s.working_orders.length === 0 ? (
          <p className="text-muted-foreground text-sm"><Sourced f={f} stamp={stampNow()}>{stale ? `None known (${staleReason(f)}).` : "None."}</Sourced></p>
        ) : (
          <ScrollBox label={`${label(s.engine)} working orders`}>
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="bg-muted text-xs">
                <tr><th scope="col" className="p-2">Kind</th><th scope="col" className="p-2">Side</th><th scope="col" className="p-2">Type</th><th scope="col" className="p-2">Qty</th><th scope="col" className="p-2">Limit</th><th scope="col" className="p-2">Stop</th><th scope="col" className="p-2">Broker status</th></tr>
              </thead>
              <tbody>
                {s.working_orders.map((o) => (
                  <tr key={o.client_order_id} className="border-border border-t">
                    <td className="p-2">{o.kind}</td><td className="p-2">{o.side}</td><td className="p-2">{words(o.type)}</td>
                    <td className="p-2 tabular-nums">{num(o.qty)}</td><td className="p-2 tabular-nums">{price(o.limit_price)}</td><td className="p-2 tabular-nums">{price(o.stop_price)}</td>
                    <td className="p-2">{o.broker_status ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
      </div>

      <div>
        <h3 className="mb-1 text-sm font-semibold">Service levels</h3>
        {SLO_ROWS.every((row) => s.slo[row.key] === null) ? (
          <p className="text-muted-foreground mb-1 text-xs" data-testid="slo-none">No service level is in this snapshot: none is known, and none is read as within its limit.</p>
        ) : null}
        <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {SLO_ROWS.map((row) => {
            // The heartbeat's age is as of the snapshot: the snapshot's own age is added, so it is the age now.
            const v = row.key === "heartbeat_age_s" && s.slo[row.key] !== null ? s.slo[row.key]! + Math.round(snap.age_s) : s.slo[row.key];
            const verdict = sloVerdict(row, v, s.engine);
            return (
              <li key={row.key} className="bg-inset border-border rounded-card min-w-0 border p-3">
                <span className="eyebrow block">{row.label}</span>
                <span className="mt-1 block font-mono text-lg font-semibold tracking-tight tabular-nums">{v === null ? "—" : `${num(v, row.unit === "s" ? 0 : 0)} ${row.unit}`}</span>
                {v === null ? <Badge className="mt-1" tone="neutral" unknown>Not reported</Badge> : verdict ? <Badge className="mt-1" tone={verdict.ok ? "good" : "bad"}>{verdict.ok ? `Within ${verdict.limit} ${row.unit}` : `Over ${verdict.limit} ${row.unit}`}</Badge> : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
