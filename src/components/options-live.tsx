import Link from "next/link";
import { PendingMark } from "@/components/client/pending-mark";
import { LiveHeartbeat, Sourced } from "@/components/client/ages";
import { LiveDecisions, LiveFills, LivePositions } from "@/components/client/live-panels";
import { ProtectionRecord, TileBadge } from "@/components/desk-parts";
import { OptionsDesk } from "@/components/options-desk";
import { headStart, Late, Pane, Safety, When } from "@/components/pane";
import { AccountsSkipped, FreshBadge, NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Explain } from "@/components/ui/explain";
import { ExpiryTimeline } from "@/components/expiry-timeline";
import { Activity } from "lucide-react";
import type { Seed } from "@/components/client/live-store";
import { STARTING_CAPITAL_USD } from "@/lib/capital";
import { loadDesk, type Desk } from "@/lib/desk-data";
import { EXEC_LIMITS } from "@/lib/exec-limits";
import { butStale, freshnessOf, isStale, type Freshness } from "@/lib/freshness";
import { usd } from "@/lib/format";
import { startOrders, type StartedOrders } from "@/lib/live-read";
import type { AccountLabels } from "@/lib/live-store";
import { accountLabels, ordersAnswer, snapshotAnswer } from "@/lib/live-view";
import { hero } from "@/lib/now-state";
import { nyDate } from "@/lib/ny";
import { occExpiry } from "@/lib/options-day";
import { readDecisions, readReports, type OrdersList } from "@/lib/reads";
import type { ApiResult } from "@/lib/api";
import { ACCOUNT_SEP, killFileOf, tilesOf, type SafetyView } from "@/lib/safety";
import { deskSafety } from "@/lib/safety-input";
import { isNoneYet, snapshotSource } from "@/lib/sources";
import { accountLine, accountRows, rowsFreshness, type AccountRows } from "@/lib/snapshot-rows";
import { stampNow } from "@/lib/stamp";
import type { SnapshotRow } from "@/lib/types";

const ENGINE = "options_clone";
/** Execution's heartbeat limit: past it, entries stop. */
const HEARTBEAT_MAX_S = EXEC_LIMITS.heartbeatMaxS;

function Fact({ term, children, testId }: { term: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="border-border bg-inset rounded-card border p-3" data-testid={testId}>
      <dt className="eyebrow">{term}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm">{children}</dd>
    </div>
  );
}

const NOT_IN_SNAPSHOT = "Not in snapshot";

type Orders = ApiResult<OrdersList>;

/** What every panel of the page reads: the desk, the engine's snapshot and how fresh it is, and the day. */
interface Day {
  d: Desk;
  orders: Orders;
  /** Every account's row of the engine's snapshot, never only the first, and how many could not be read. */
  acc: AccountRows;
  /** Over every row: the oldest row's age, late when any row is. */
  f: Freshness;
  stale: boolean;
  nowMs: number;
  today: string;
  /** What the panels kept current between two draws start from (client/live-panels.tsx): one object for all of them. */
  seed: Seed;
  /** The engine's accounts, sorted, and their mark: a position is named by its place in them (live-view.ts). */
  accounts: AccountLabels;
}


/** The Options Clone as a live desk: now, today's decisions, positions, fills, expiry, focus, protection record. */
async function dayOf(desk: Promise<Desk>, ordersRead: Promise<StartedOrders>): Promise<Day> {
  const [d, { orders, startedAt }] = await Promise.all([desk, ordersRead]);
  const r = d.snapshots[ENGINE];
  const acc = accountRows(r);
  const f = rowsFreshness(acc.rows);
  const nowMs = d.now.getTime();
  const today = nyDate(nowMs);
  const seed = { engine: ENGINE, orders: ordersAnswer(orders, startedAt, stampNow(), today), snapshot: snapshotAnswer(r, orders.ok ? orders.data.rows : [], nowMs, d.snapshotsStartedAt, stampNow()) };
  return { d, orders, acc, f, stale: isStale(f), nowMs, today, seed, accounts: accountLabels(acc.rows) };
}

/**
 * The Options Clone as a live desk: now, today's decisions, positions, fills, expiry, focus, protection record.
 * Waits for no read: the reads are started and, after a short head start, the frame is returned; each pane arrives
 * with its own answer.
 */
export async function OptionsLive() {
  const desk = loadDesk();
  const started = startOrders(ENGINE);
  const orders = started.then((x) => x.orders);
  const tca = readReports("tca", ENGINE);
  const day = dayOf(desk, started);
  // Started with the other reads, not after them: the day asked for is the New York day of this draw.
  const decisions = readDecisions(ENGINE, nyDate(stampNow()));
  const view = desk.then(deskSafety);
  const now = Promise.all([day, view]);
  const decided = Promise.all([day, decisions]);
  const fills = Promise.all([day, tca]);
  await headStart(desk, orders, day, now, decided, fills);

  return (
    <>
      <PageTitle title="Options Clone">
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone="info">First live engine</Badge>
          <Late name="Freshness">
            <When p={day}>
              {({ acc, f, today }) => (
                <>
                  {acc.rows.some((x) => x.state.positions.some((p) => occExpiry(p.occ ?? null) === today)) ? <a href="#expiry-h" className="no-underline"><Badge tone="warn">Expiry day</Badge></a> : null}
                  <FreshBadge f={f} />
                </>
              )}
            </When>
          </Late>
        </span>
      </PageTitle>
      <Explain summary="About this engine">
        <p className="text-muted-foreground text-sm">
          The engine that goes live first: single-leg long options, one contract at a time, on a planned {usd(STARTING_CAPITAL_USD)} of starting capital. Its readiness is on{" "}
          <Link href="/readiness" className="text-primary underline">Readiness<PendingMark /></Link>; its limits are on <Link href="/live" className="text-primary underline">Live<PendingMark /></Link>.
        </p>
      </Explain>

      {/* Each data panel is drawn on its own: one that is slow or throws says so in its place, and the rest, the safety card included, stay. */}
      <Pane name="Now">
        <When p={now}>{([x, v]) => <NowCard day={x} view={v} />}</When>
      </Pane>
      <Pane name="Today's decisions">
        <When p={decided}>{([x, dec]) => <LiveDecisions seed={x.seed} decisions={dec} />}</When>
      </Pane>
      <Pane name="Positions">
        <When p={day}>{(x) => <LivePositions seed={x.seed} accounts={x.accounts} />}</When>
      </Pane>
      <Pane name="Fills and execution quality">
        <When p={fills}>{([x, t]) => <LiveFills seed={x.seed} tca={t} />}</When>
      </Pane>
      <Pane name="Expiry day">
        <When p={day}>{(x) => <ExpiryBanner day={x} />}</When>
      </Pane>
      <Pane name="Focus names">
        <OptionsDesk />
      </Pane>
      <Pane name="Protection record">
        <When p={orders}>{(o) => <ProtectionRecord orders={o} />}</When>
      </Pane>
      <Safety desk={desk} compact />
    </>
  );
}

function NowCard({ day, view }: { day: Day; view: SafetyView }) {
  const { d, acc } = day;
  const r = d.snapshots[ENGINE];
  const src = snapshotSource(ENGINE);
  // One block per account: a second account's position, kill or latch is said, never only the first row's.
  // Every row skipped is not "no snapshot": the skipped line below says it, so no block claims there is none.
  const each: (SnapshotRow | null)[] = acc.rows.length > 0 ? acc.rows : acc.skipped > 0 ? [] : [null];
  return (
    <Card aria-labelledby="now-h" data-testid="now-state">
      <CardTitle id="now-h" icon={Activity}>Now</CardTitle>
      {each.map((snap, i) => (
        <AccountNow key={snap?.account_ref ?? i} d={d} view={view} snap={snap} name={acc.rows.length > 1 && snap ? accountLine(ENGINE, snap, acc.rows) : null} />
      ))}
      <Explain className="mt-2" summary="What counts as entries off">
        <p className="text-muted-foreground text-xs">Execution&apos;s latches, its own pauses (such as ENTITLEMENT_LOST), the session&apos;s disarm codes and its health codes. The clone&apos;s own reasons for holding entries off (a failed loop, quotes unfit) are not in the snapshot yet.</p>
      </Explain>
      {acc.rows.length === 0 && acc.skipped === 0 ? <div className="mt-2">{r && !r.ok && !isNoneYet(r) ? <ReadFailed what="Snapshot" r={r} /> : <NotReported what="Snapshot" why={`Nothing has arrived for ${src.what}.`} source={src} last={null} />}</div> : null}
      {acc.skipped > 0 ? <div className="mt-2"><AccountsSkipped engine={ENGINE} n={acc.skipped} /></div> : null}
    </Card>
  );
}

/** One account's row of the engine's snapshot: what it is doing, its arming, kill, entries-off codes and heartbeat. */
function AccountNow({ d, view, snap, name }: { d: Desk; view: SafetyView; snap: SnapshotRow | null; name: string | null }) {
  const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
  const stale = isStale(f);
  const h = hero({ snapshot: snap, kill: killFileOf(d.control.ok ? d.control.data : null, ENGINE), market: d.market });
  const offCodes = snap ? [...new Set([...snap.state.latches, ...(snap.state.entries_off_codes ?? []), ...(snap.state.disarmed_codes ?? []), ...snap.state.health.codes])] : [];
  // Arming and kill come from the safety tiles: the same words, and the same "in dispute" when control and the snapshot disagree.
  const armTile = view.tiles.find((t) => t.kind === "arm" && (snap ? t.key === `arm-${snap.account_ref}` : true));
  const kills = tilesOf(view, "kill", ENGINE);
  // With more than one account, each has its own kill tile, keyed by its account.
  const killTile = kills.length > 1 && snap ? kills.find((t) => t.key === `kill-${ENGINE}${ACCOUNT_SEP}${snap.account_ref}`) : kills[0];
  // Arming and kill are the control state's words: they are as current as it is.
  const control = view.sources.find((s) => s.key === "control");
  const stamp = stampNow();
  return (
    <div data-account={snap?.account_ref} className={name ? "border-border rounded-card mt-3 border p-3" : undefined}>
      {name ? <h3 className="font-semibold">{name}</h3> : null}
      <p className="mt-3 flex flex-wrap items-center gap-2">
        <Sourced f={f} stamp={stamp}>
          <Badge tone={h.tone} unknown={!snap} size="md">{h.word}</Badge>
          <span className="text-base">{h.line}</span>
        </Sourced>
      </p>
      <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Fact term="Arming" testId="fact-arming">
          <Sourced f={control?.fresh ?? null} lateAfterS={control?.lateAfterS} stamp={stamp}>
            <TileBadge tile={armTile} missing="Unknown" />
          </Sourced>
        </Fact>
        <Fact term="Kill switch" testId="fact-kill">
          <Sourced f={control?.fresh ?? null} lateAfterS={control?.lateAfterS} stamp={stamp}>
            <TileBadge tile={killTile} missing="Unknown" />
          </Sourced>
        </Fact>
        <Fact term="Entries off" testId="fact-entries-off">
          {!snap ? <Badge tone="neutral" unknown>{NOT_IN_SNAPSHOT}</Badge> : offCodes.length === 0 && snap.state.kill_state > 0 && !stale ? <Sourced f={f} stamp={stamp}><Badge tone="neutral">No code: see Kill switch</Badge></Sourced> : offCodes.length === 0 ? <Sourced f={f} stamp={stamp}><Badge tone={stale ? "warn" : "good"}>{stale ? `None, ${butStale(f)}` : "None"}</Badge></Sourced> : offCodes.map((c) => <Badge key={c} tone="bad">{c}</Badge>)}
        </Fact>
        {/* Execution works the heartbeat's age out when it builds the snapshot: judged at that moment, and the snapshot's lateness says when that was. */}
        <Fact term="Heartbeat" testId="fact-heartbeat">
          {!snap ? <Badge tone="neutral" unknown>{NOT_IN_SNAPSHOT}</Badge> : snap.state.slo.heartbeat_age_s === null ? <Sourced f={f} stamp={stamp}><Badge tone="warn">None since execution started</Badge></Sourced> : <LiveHeartbeat atSnapshotS={snap.state.slo.heartbeat_age_s} maxS={HEARTBEAT_MAX_S} snapshot={f} stamp={stamp} />}
        </Fact>
      </dl>
    </div>
  );
}

function ExpiryBanner({ day }: { day: Day }) {
  const expiringToday = day.acc.rows.flatMap((x) => x.state.positions.filter((p) => occExpiry(p.occ ?? null) === day.today));
  return expiringToday.length > 0 ? (
      <section role="alert" aria-labelledby="expiry-h" data-testid="expiry-banner" className="border-warn bg-warn-bg rounded-lg border p-4">
        <h2 id="expiry-h" className="text-warn font-semibold">Expiry day: {expiringToday.length === 1 ? "the contract held expires today" : `${expiringToday.length} contracts held expire today`}</h2>
        <ExpiryTimeline close={day.d.closesAt} />
      </section>
  ) : null;
}
