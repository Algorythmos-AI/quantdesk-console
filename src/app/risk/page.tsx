import { ArmLimits } from "@/components/desk-parts";
import { FreshBadge, NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { MAX_ASK_USD, MAX_ENTRY_USD, STARTING_CAPITAL_USD } from "@/lib/capital";
import { loadDesk } from "@/lib/desk-data";
import { EXEC_LIMITS } from "@/lib/exec-limits";
import { freshnessOf, isStale } from "@/lib/freshness";
import { num, usd } from "@/lib/format";
import { label } from "@/lib/safety";
import { snapshotSource } from "@/lib/sources";

export const dynamic = "force-dynamic";
export const metadata = { title: "Risk" };

const KILL: Record<number, string> = { 1: "On, state 1: no entries", 2: "On, state 2: cancelling orders", 3: "On, state 3: flattening" };

/** Dollar limits, latches, kills and caps in one place: what may stop an entry, and how much room is left. */
export default async function RiskPage() {
  const d = await loadDesk();
  const nowMs = d.now.getTime();
  const arm = d.control.ok ? d.control.data.arms : [];
  const live = arm.find((a) => a.armed && a.record && Date.parse(a.record.expires_at) > nowMs);
  const snaps = d.engines.map((e) => {
    const r = d.snapshots[e];
    return { e, r, snap: r && r.ok ? (r.data.rows[0] ?? null) : null };
  });
  const known = snaps.filter((x) => x.snap !== null);
  const openPositions = known.reduce((a, x) => a + x.snap!.state.positions.length, 0);
  const usedGross = known.reduce((a, x) => a + x.snap!.state.used_usd, 0);
  const allKnown = known.length === snaps.length && snaps.length > 0;
  return (
    <>
      <PageTitle title="Risk" />
      <p className="text-muted-foreground text-sm">
        What can stop an entry, and how much room is left: the owner&apos;s dollar limits from the arming record, each engine&apos;s latches and kill, and execution&apos;s fixed caps. No limit here stops an exit.
      </p>

      <Card aria-labelledby="arm-h" data-testid="risk-arming">
        <CardTitle id="arm-h">Dollar limits (arming record)</CardTitle>
        {!d.control.ok ? (
          <div className="mt-2"><ReadFailed what="Arming" r={d.control} /></div>
        ) : live && live.record ? (
          <div className="mt-2 text-sm">
            <p className="flex flex-wrap items-center gap-2"><Badge tone="info">Armed</Badge> {live.account_ref}, until <time dateTime={live.record.expires_at}>{live.record.expires_at}</time></p>
            <ArmLimits rec={live.record} />
            <ul className="mt-2 space-y-1" data-testid="room">
              <li>
                Positions open: {allKnown ? <strong className="tabular-nums">{openPositions}</strong> : <Badge tone="warn" unknown>not known</Badge>} of {num(live.record.max_positions)}
              </li>
              <li>
                Committed across engines: {allKnown ? <strong className="tabular-nums">{usd(usedGross)}</strong> : <Badge tone="warn" unknown>not known</Badge>} of {usd(live.record.max_gross_usd)} gross
              </li>
            </ul>
            {!allKnown ? <p className="text-muted-foreground mt-1 text-xs">Room left is not shown while any engine&apos;s snapshot is missing: a total over some engines would read as more room than there is.</p> : null}
          </div>
        ) : (
          <div className="mt-2">
            <NotReported what="Dollar limits in force" why="Not armed: no arming record is in force, so no dollar limit applies and no entry can be sent. The owner sets every figure when arming." />
          </div>
        )}
      </Card>

      <Card aria-labelledby="eng-h" data-testid="risk-engines">
        <CardTitle id="eng-h">Per engine: budget, latches, kill</CardTitle>
        <ScrollBox label="Per engine risk">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Engine</th><th scope="col" className="p-2">Snapshot</th><th scope="col" className="p-2">Budget used / left</th><th scope="col" className="p-2">Latches</th><th scope="col" className="p-2">Kill</th></tr></thead>
            <tbody>
              {snaps.map(({ e, snap }) => {
                const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
                const kf = d.control.ok ? d.control.data.kill.engines[e] : undefined;
                return (
                  <tr key={e} className="border-border border-t" data-testid={`risk-${e}`}>
                    <th scope="row" className="p-2 font-medium">{label(e)}</th>
                    <td className="p-2"><FreshBadge f={f} /></td>
                    <td className="p-2 tabular-nums">{snap ? `${usd(snap.state.used_usd)} / ${usd(snap.state.left_usd)} of ${usd(snap.state.budget_usd)}` : <span className="text-muted-foreground">not in snapshot</span>}</td>
                    <td className="p-2">{!snap ? <Badge tone="neutral" unknown>Not known</Badge> : snap.state.latches.length ? snap.state.latches.map((c) => <Badge key={c} tone="bad">{c}</Badge>) : <Badge tone={isStale(f) ? "warn" : "good"}>{isStale(f) ? "None, but late" : "None"}</Badge>}</td>
                    <td className="p-2">{!kf ? <Badge tone="warn" unknown>Unknown</Badge> : kf.unreadable ? <Badge tone="bad">Unreadable, counts as on</Badge> : kf.state ? <Badge tone="bad">{KILL[kf.state] ?? `On, state ${kf.state}`}</Badge> : <Badge tone="good">Off</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollBox>
        {snaps.filter((x) => !x.snap).map(({ e, r }) => (
          <div key={e} className="mt-2">
            {r && !r.ok && r.reason !== "not_found" ? <ReadFailed what={`${label(e)} snapshot`} r={r} /> : <NotReported what={`${label(e)} snapshot`} why="Budget and latches are not known without it." source={snapshotSource(e)} />}
          </div>
        ))}
      </Card>

      <Card aria-labelledby="caps-h" data-testid="risk-caps">
        <CardTitle id="caps-h">Execution&apos;s fixed caps on every entry</CardTitle>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>Size is the least of the engine budget, {Math.round(EXEC_LIMITS.equityFraction * 100)}% of equity and buying power. At {usd(STARTING_CAPITAL_USD)} that is {usd(MAX_ENTRY_USD)}: one contract with an ask of {usd(MAX_ASK_USD)} or less.</li>
          <li>One name holds at most {Math.round(EXEC_LIMITS.concentrationFraction * 100)}% of the gross limit.</li>
          <li>An option quote must be under {EXEC_LIMITS.maxQuoteAgeOptionS} s old, its spread under {EXEC_LIMITS.maxSpreadOptionPct}%, and the limit within {EXEC_LIMITS.collarOptionPct}% of the mid.</li>
          <li>At most {EXEC_LIMITS.maxOrdersPerMinute} entry orders a minute; an engine silent for {EXEC_LIMITS.heartbeatMaxS} s loses its entries.</li>
          <li>Two engines each down more than {usd(EXEC_LIMITS.correlatedLossUsd)} on one day turn both off.</li>
          <li>Flat by the close minus {EXEC_LIMITS.flatBeforeCloseMin} minutes; the expiry-day times are on Calendar.</li>
        </ul>
        <p className="text-muted-foreground mt-2 text-xs">Constants in the console (<code>src/lib/exec-limits.ts</code>, <code>src/lib/capital.ts</code>) that mirror execution&apos;s code; they are not read from the gateway.</p>
      </Card>
    </>
  );
}
