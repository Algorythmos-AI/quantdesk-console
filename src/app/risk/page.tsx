import { ArmLimits, ArmNote, ArmWord, TileBadge } from "@/components/desk-parts";
import { Countdown, Sourced, SourcedBlock } from "@/components/client/ages";
import { RealisedCard, type LossLimits } from "@/components/realised";
import { headStart, Pane, When } from "@/components/pane";
import { AccountsSkipped, FreshBadge, NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat, type StatMeter } from "@/components/ui/stat";
import { ShieldCheck } from "lucide-react";
import { MAX_ASK_USD, MAX_ENTRY_USD, STARTING_CAPITAL_USD } from "@/lib/capital";
import { loadDesk, type Desk } from "@/lib/desk-data";
import { EXEC_LIMITS } from "@/lib/exec-limits";
import { freshnessOf, isStale } from "@/lib/freshness";
import { num, usd } from "@/lib/format";
import { ACCOUNT_SEP, controlFreshness, label, tilesOf } from "@/lib/safety";
import { readTrades } from "@/lib/reads";
import { roomOf } from "@/lib/risk-room";
import { accountLine, accountRows } from "@/lib/snapshot-rows";
import { deskSafety } from "@/lib/safety-input";
import { isNoneYet, snapshotSource } from "@/lib/sources";
import { stampNow } from "@/lib/stamp";
import { NyTime } from "@/components/ny-time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Risk" };

/**
 * How full a limit is, as a tone: from 80% (and at the limit, which is allowed) amber; past it red. The words always
 * say the figures, so the tone is never the only carrier.
 */
function roomTone(used: number, max: number): StatMeter["tone"] {
  if (used > max) return "bad";
  if (!(max > 0)) return "neutral";
  return used / max >= 0.8 ? "warn" : "info";
}

/**
 * A figure past its limit, said in words. A zero cap is a valid limit and draws no bar (it has no share to draw), so
 * a breach of it would otherwise show nothing: this says it whatever the bar does.
 */
function Over({ used, max }: { used: number | null | undefined; max: number }) {
  return used != null && used > max ? <Badge tone="bad" className="mt-1 flex w-fit">Over the limit</Badge> : null;
}

type Unread = "failed" | "none_sent" | null;

function riskOf(d: Desk) {
  const view = deskSafety(d);
  const nowMs = d.now.getTime();
  const arm = d.control.ok ? d.control.data.arms : [];
  const live = arm.find((a) => a.armed && a.record && Date.parse(a.record.expires_at) > nowMs);
  // Every account's row of every engine, never only the first: a second account's position is counted too.
  const snaps = d.engines.map((e) => {
    const r = d.snapshots[e];
    return { e, r, ...accountRows(r) };
  });
  const { openPositions, usedGross, allKnown, acct, fresh } = roomOf({ snaps, armed: live ? live.account_ref : null });
  // The limit is on what the broker holds (execution's guard counts every position there), so that count is the figure
  // held against it. The engines' own total stands in only when execution did not send one.
  const atBroker = acct != null && acct.brokerPositionCount !== null;
  // It is the whole account's, so one row of the armed account carries it: another engine's missing row never hides it.
  const held = atBroker ? acct.brokerPositionCount : allKnown ? openPositions : null;
  // Why a row is missing: a read that failed or a row that could not be read, or no snapshot sent yet.
  const unread: Unread = allKnown ? null : snaps.some((x) => x.skipped > 0 || (x.r && !x.r.ok && !isNoneYet(x.r))) ? "failed" : "none_sent";
  return { unread, d, view, live, snaps, openPositions, usedGross, allKnown, acct, fresh, held, atBroker };
}

/** How far back the closed trades are read: the week execution counts (Monday to today) is never longer than this. */
const TRADE_DAYS_BACK = 8;

/**
 * Not armed is an answer, not a feed that is missing: said plainly, in the look of a note. Said flatly only while the
 * control state is current, every engine's row was read and none still says armed; otherwise it is what one source
 * says, and why it may not hold is said with it (rule 7).
 */
function NoLimits({ late, rowArmed, unread }: { late: boolean; rowArmed: boolean; unread: Unread }) {
  const box = "border-border bg-muted text-muted-foreground rounded-md border border-dashed p-3 text-sm";
  if (late || rowArmed || unread)
    return (
      <p data-testid="no-limits" className={box}>
        <strong className="text-foreground">Whether a dollar limit is in force is not known.</strong> The control state shows no arming in force, but {rowArmed ? "an engine's snapshot still says it is armed" : late ? "that answer is not current" : unread === "failed" ? "not every engine's snapshot could be read to confirm it" : "not every engine has sent a snapshot yet to confirm it"}. The owner sets every figure when arming.
      </p>
    );
  return (
    <p data-testid="no-limits" className={box}>
      <strong className="text-foreground">No dollar limit is in force.</strong> Not armed: no arming record is in force, so no entry can be sent. The owner sets every figure when arming.
    </p>
  );
}

/** The loss limits to say beside the closed trades: those of the arming record in force, or why there is none. */
function lossLimits({ d, live }: ReturnType<typeof riskOf>): LossLimits {
  if (!d.control.ok) return { state: "unknown" };
  const cf = controlFreshness(d.control.data.as_of, d.now);
  const late = isStale(cf) || cf.state === "unknown";
  return live && live.record ? { state: "armed", account: live.account_ref, dayUsd: live.record.per_day_max_loss_usd, weekUsd: live.record.per_week_max_loss_usd, late } : { state: "not-armed", late };
}

/**
 * Dollar limits, latches, kills and caps in one place: what may stop an entry, and how much room is left. Waits for
 * no read: the read is started and, after a short head start, the frame is returned (components/pane.tsx).
 */
export default async function RiskPage() {
  const risk = loadDesk().then(riskOf);
  // The closed trades are their own read in their own pane: failing, they say so there and take nothing else down.
  // If the desk cannot be worked out, the sum is still drawn, with its limits not known.
  const drawnAt = stampNow();
  const beside = risk.then(
    (r) => ({ limits: lossLimits(r), nowMs: r.d.now.getTime() }),
    (): { limits: LossLimits; nowMs: number } => ({ limits: { state: "unknown" }, nowMs: drawnAt }),
  );
  const realised = Promise.all([readTrades(TRADE_DAYS_BACK), beside]);
  await headStart(risk, realised);
  return (
    <>
      <PageTitle title="Risk" />
      <p className="text-muted-foreground text-sm">
        What can stop an entry, and how much room is left: the owner&apos;s dollar limits from the arming record, each engine&apos;s latches and kill, and execution&apos;s fixed caps. No limit here stops an exit.
      </p>

      <Pane name="Dollar limits">
        <When p={risk}>
          {({ d, live, snaps, openPositions, usedGross, allKnown, acct, fresh, held, atBroker, unread }) => (
      <Card aria-labelledby="arm-h" data-testid="risk-arming">
        <CardTitle id="arm-h" icon={ShieldCheck}>Dollar limits (arming record)</CardTitle>
        {!d.control.ok ? (
          <div className="mt-2"><ReadFailed what="Arming" r={d.control} /></div>
        ) : live && live.record ? (
          <div className="mt-2 text-sm">
            <p className="flex flex-wrap items-center gap-2"><ArmWord word="Armed" tone="info" cf={d.control.ok ? controlFreshness(d.control.data.as_of, d.now) : null} /> {live.account_ref}, until <NyTime iso={live.record.expires_at} />, <Countdown iso={live.record.expires_at} drawnAtMs={d.now.getTime()} stamp={stampNow()} /></p>
            <ArmNote cf={d.control.ok ? controlFreshness(d.control.data.as_of, d.now) : null} />
            <ArmLimits rec={live.record} />
            {/* The room left, as figures with meters: a figure that is not known draws no bar, never an empty one. The
                figures go late with the rows they are counted from, at the draw or later in the browser (rule 7). */}
            <SourcedBlock f={fresh} stamp={stampNow()} className="mt-3">
            <div className="grid gap-2 sm:grid-cols-3" data-testid="room">
              <Stat
                label="Positions held"
                value={held !== null ? String(held) : "Not known"}
                sub={<>{atBroker ? `As execution counts it: every position at the broker. ${allKnown ? `The engines list ${openPositions}.` : "How many the engines list is not known."}` : allKnown ? "Counted over the engines' own positions: execution did not send the broker's count." : "The broker's count was not sent, or could not be read."}<Over used={held} max={live.record.max_positions} /></>}
                meter={{ value: held, max: live.record.max_positions, text: `Positions held${atBroker ? " at the broker" : allKnown ? " by the engines" : ""}: ${held ?? "not known"}; the limit is ${num(live.record.max_positions)}`, tone: held !== null ? roomTone(held, live.record.max_positions) : undefined }}
              />
              <Stat label="Committed by the engines" value={allKnown ? usd(usedGross) : "Not known"} sub="Held and working entries." />
              <Stat
                label="Gross exposure"
                value={acct?.grossUsd != null ? usd(acct.grossUsd) : "Not in snapshot"}
                sub={<>As execution counts it: every position at the broker, at its entry price.<Over used={acct?.grossUsd} max={live.record.max_gross_usd} /></>}
                meter={{
                  value: acct?.grossUsd ?? null,
                  max: live.record.max_gross_usd,
                  text: `${acct?.grossUsd != null ? usd(acct.grossUsd) : "Not in snapshot"} against a limit of ${usd(live.record.max_gross_usd)}${acct?.brokerPositionCount != null ? `, over ${acct.brokerPositionCount} position${acct.brokerPositionCount === 1 ? "" : "s"} at the broker` : ""}`,
                  tone: acct?.grossUsd != null ? roomTone(acct.grossUsd, live.record.max_gross_usd) : undefined,
                }}
              />
            </div>
            </SourcedBlock>
            {!allKnown ? <p className="text-muted-foreground mt-1 text-xs">The engines&apos; totals are not shown while any engine&apos;s snapshot is missing, has no row for the armed account, or has an account row that could not be read: a total over some of them would read as more room than there is.</p> : null}
          </div>
        ) : (
          <div className="mt-2">
            {/* "Not armed" is the control document's answer too, judged by its age as Live judges it (rule 7). */}
            <p className="mb-2 flex flex-wrap items-center gap-2 text-sm"><ArmWord word="Not armed" tone="neutral" cf={controlFreshness(d.control.data.as_of, d.now)} /></p>
            <ArmNote cf={controlFreshness(d.control.data.as_of, d.now)} />
            <NoLimits late={controlFreshness(d.control.data.as_of, d.now).state !== "fresh"} rowArmed={snaps.some(({ rows }) => rows.some((x) => x.state.armed))} unread={unread} />
          </div>
        )}
      </Card>
          )}
        </When>
      </Pane>

      <Pane name="Made or lost on closed trades">
        <When p={realised}>{([trades, b]) => <RealisedCard trades={trades} limits={b.limits} nowMs={b.nowMs} daysBack={TRADE_DAYS_BACK} />}</When>
      </Pane>

      <Pane name="Per engine">
        <When p={risk}>
          {({ view, snaps }) => {
            const control = view.sources.find((x) => x.key === "control");
            return (
      <Card aria-labelledby="eng-h" data-testid="risk-engines">
        <CardTitle id="eng-h">Per engine: budget, latches, kill</CardTitle>
        <ScrollBox label="Per engine risk">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Engine</th><th scope="col" className="p-2">Snapshot</th><th scope="col" className="p-2">Budget</th><th scope="col" className="p-2">Latches</th><th scope="col" className="p-2">Kill</th></tr></thead>
            <tbody>
              {snaps.flatMap(({ e, rows }) => {
                // One row per account, named by its account when there is more than one; none: the engine's one row.
                const kills = tilesOf(view, "kill", e);
                return (rows.length > 0 ? rows : [null]).map((snap) => {
                const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
                const kill = kills.length > 1 && snap ? kills.find((t) => t.key === `kill-${e}${ACCOUNT_SEP}${snap.account_ref}`) : kills[0];
                return (
                  <tr key={`${e}-${snap?.account_ref ?? ""}`} className="border-border border-t" data-testid={`risk-${e}`} data-account={snap?.account_ref}>
                    <th scope="row" className="p-2 font-medium">{snap ? accountLine(e, snap, rows) : label(e)}</th>
                    <td className="p-2"><FreshBadge f={f} /></td>
                    <td className="p-2 tabular-nums">{snap ? <SourcedBlock f={f} stamp={stampNow()}>{!snap.state.armed && snap.state.budget_usd === 0 ? `${snap.state.used_usd > 0 ? `Used ${usd(snap.state.used_usd)}. ` : ""}No budget in force: execution reports this engine not armed` : `Used ${usd(snap.state.used_usd)} of ${usd(snap.state.budget_usd)}; ${usd(snap.state.left_usd)} left`}</SourcedBlock> : <span className="text-muted-foreground">not in snapshot</span>}</td>
                    <td className="p-2">{!snap ? <Badge tone="neutral" unknown>Not known</Badge> : snap.state.latches.length ? snap.state.latches.map((c) => <Badge key={c} tone="bad">{c}</Badge>) : <Sourced f={f} stamp={stampNow()}><Badge tone={isStale(f) ? "warn" : "good"}>{!isStale(f) ? "None" : f.state === "unknown" ? "None, but age not known" : "None, but late"}</Badge></Sourced>}</td>
                    <td className="p-2"><span className="flex flex-wrap items-center gap-1"><Sourced f={control?.fresh ?? null} lateAfterS={control?.lateAfterS} stamp={stampNow()}><TileBadge tile={kill} missing="Unknown" /></Sourced></span></td>
                  </tr>
                );
                });
              })}
            </tbody>
          </table>
        </ScrollBox>
        {snaps.filter((x) => x.rows.length === 0 && x.skipped === 0).map(({ e, r }) => (
          <div key={e} className="mt-2">
            {r && !r.ok && !isNoneYet(r) ? <ReadFailed what={`${label(e)} snapshot`} r={r} /> : <NotReported what={`${label(e)} snapshot`} why="Budget and latches are not known without it." source={snapshotSource(e)} />}
          </div>
        ))}
        {snaps.filter((x) => x.skipped > 0).map(({ e, skipped }) => (
          <div key={`skipped-${e}`} className="mt-2"><AccountsSkipped engine={e} n={skipped} /></div>
        ))}
      </Card>
            );
          }}
        </When>
      </Pane>

      <Card aria-labelledby="caps-h" data-testid="risk-caps">
        <CardTitle id="caps-h">Execution&apos;s fixed caps on every entry</CardTitle>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>Size is the least of the engine budget, {Math.round(EXEC_LIMITS.equityFraction * 100)}% of equity and buying power. At the planned live starting capital of {usd(STARTING_CAPITAL_USD)} that is {usd(MAX_ENTRY_USD)}: one contract with an ask of {usd(MAX_ASK_USD)} or less. The console is not sent the account&apos;s equity, so on an account of another size this figure does not apply.</li>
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
