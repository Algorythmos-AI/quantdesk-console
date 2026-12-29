import Link from "next/link";
import { CalendarClock, CircleCheck, CircleHelp, ClipboardList, Hand, ListChecks, Moon, OctagonAlert, Search, TriangleAlert, type LucideIcon } from "lucide-react";
import { AgedWords, Sourced } from "@/components/client/ages";
import { ArmedNowLine } from "@/components/client/armed-now";
import { LocalTime } from "@/components/client/local-time";
import { PendingMark } from "@/components/client/pending-mark";
import { NyTime } from "@/components/ny-time";
import { ReadFailed } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { armedNowOf } from "@/lib/armed-now";
import { isStale } from "@/lib/freshness";
import { lateHeadline, lateSentence, morningView, nightWords, tonightOf, type Chip, type MorningInput, type MorningLine, type MorningView, type Tonight, type VerdictKind } from "@/lib/morning";
import { autoOf } from "@/lib/morning-auto";
import { calendarDays, morningInput, type MorningReads } from "@/lib/morning-input";
import { nyStamp } from "@/lib/ny";
import { CONTROL_LATE_AFTER_S, label } from "@/lib/safety";
import { snapshotSource } from "@/lib/sources";
import { stampNow } from "@/lib/stamp";
import { cn } from "@/lib/utils";

// The parts of the night that has just ended, shared by Home and Last night so that both say the same. They only read.
// The verdict and every word of it are worked out in lib/morning.ts from what lib/morning-input.ts could read; this
// file draws them. It has no control on it: nothing here arms, disarms or changes anything.

/** Each verdict as an icon and a word together, with its tone: never colour alone (rule 7). */
const LOOK: Record<VerdictKind, { Icon: LucideIcon; edge: string; mark: string; word: string }> = {
  red: { Icon: OctagonAlert, edge: "border-l-bad", mark: "border-bad bg-bad-bg text-bad", word: "text-bad" },
  not_known: { Icon: CircleHelp, edge: "border-l-warn", mark: "border-warn bg-warn-bg text-warn", word: "text-warn" },
  owner_off: { Icon: Hand, edge: "border-l-info", mark: "border-info bg-info-bg text-info", word: "text-info" },
  closed: { Icon: Moon, edge: "border-l-muted-foreground", mark: "border-border bg-muted text-muted-foreground", word: "text-muted-foreground" },
  amber: { Icon: TriangleAlert, edge: "border-l-warn", mark: "border-warn bg-warn-bg text-warn", word: "text-warn" },
  unseen: { Icon: CircleHelp, edge: "border-l-muted-foreground", mark: "border-border bg-muted text-muted-foreground", word: "text-muted-foreground" },
  own_stop: { Icon: Hand, edge: "border-l-muted-foreground", mark: "border-border bg-muted text-muted-foreground", word: "text-muted-foreground" },
  green: { Icon: CircleCheck, edge: "border-l-good", mark: "border-good bg-good-bg text-good", word: "text-good" },
};

function Chipped({ chip }: { chip: Chip }) {
  return (
    <Badge tone={chip.tone} unknown={chip.unknown} size="md" className="max-w-full shrink-0">
      {chip.word}
    </Badge>
  );
}

/** One fact of the night: what it is, its state as an icon and a word, and a short note under it. */
function Line({ line, testId }: { line: MorningLine; testId: string }) {
  return (
    <li data-testid={testId} className="py-3 first:pt-0 last:pb-0">
      {/* The state stands beside its name, and under it when the text is so large that both do not fit. */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <span data-testid="morning-label" className="min-w-0 flex-1 basis-28 pt-1 font-semibold">{line.label}</span>
        <Chipped chip={line.chip} />
      </div>
      <p className="text-muted-foreground mt-1 text-sm">{line.note}</p>
    </li>
  );
}

/** The session calendar is read ahead and back: either failing is said once. Home says it beside Tonight. */
const calendarFailure = (r: MorningReads) => (!r.calendarAhead.ok ? r.calendarAhead : !r.calendarBack.ok ? r.calendarBack : null);

/** Every read of this draw that failed, each said in its own words: the page is drawn without it, never as if it were there. */
export function FailedReads({ r }: { r: MorningReads }) {
  return (
    <>
      {!r.control.ok ? <ReadFailed what="Arming and kill switches" r={r.control} /> : null}
      {!r.audit.ok ? <ReadFailed what="Record of actions" r={r.audit} /> : null}
      {!r.trades.ok ? <ReadFailed what="Trades" r={r.trades} /> : null}
      {!r.health.ok ? <ReadFailed what="Desk health" r={r.health} /> : null}
      {r.engines.map((e) => {
        const s = r.snapshots[e];
        return s && !s.ok ? <ReadFailed key={e} what={`${label(e)} snapshot`} r={s} source={snapshotSource(e)} /> : null;
      })}
    </>
  );
}

/** One draw's reads worked out once: what the cards of a page are drawn from. */
export interface NightDraw {
  r: MorningReads;
  input: MorningInput;
  view: MorningView;
}
export function nightOf(r: MorningReads): NightDraw {
  const input = morningInput(r);
  return { r, input, view: morningView(input) };
}

/** Which night is told of, and whether a later one is running. */
export function NightLine({ n: { input } }: { n: NightDraw }) {
  return (
    <div className="-mt-2 space-y-1">
      <p data-testid="morning-night" className="text-muted-foreground text-sm">
        {nightWords(input.night)}
      </p>
      {input.night.kind !== "not_known" && input.night.runningNow ? (
        <p data-testid="morning-running" className="text-sm">
          A session is running now. This page reports the last one that finished.
        </p>
      ) : null}
    </div>
  );
}

/** The verdict: its icon, its word and its sentence. `children` are drawn at its foot. */
export function Verdict({ n: { r, view }, children }: { n: NightDraw; children?: React.ReactNode }) {
  const asAt = new Date(r.atMs).toISOString();
  const look = LOOK[view.verdict.kind];
  const { f: autoAge } = autoOf(r.standing, r.atMs);
  // The page is as old as its answer on automatic arming, or, where that was late or undated already, as its own draw.
  const pageAge = autoAge !== null && autoAge.state !== "unknown" && !isStale(autoAge) ? autoAge : ({ state: "fresh", ageS: 0 } as const);
  return (
    <Card aria-labelledby="verdict-h" data-testid="morning-verdict" data-verdict={view.verdict.kind} className={cn("border-l-4", look.edge)}>
      <div className="flex items-start gap-3">
        <span className={cn("grid size-12 shrink-0 place-items-center rounded-full border", look.mark)}>
          <look.Icon aria-hidden className="size-7" strokeWidth={2.5} />
        </span>
        <div className="min-w-0">
          <p data-testid="verdict-word" className={cn("text-sm font-bold tracking-wide uppercase", look.word)}>
            {view.verdict.word}
          </p>
          <h2 id="verdict-h" className="text-xl leading-snug font-bold">
            <AgedWords f={pageAge} stamp={stampNow()} lateAfterS={CONTROL_LATE_AFTER_S} late={lateHeadline(view.verdict)}>{view.verdict.headline}</AgedWords>
          </h2>
        </div>
      </div>
      <p className="mt-3" data-testid="verdict-sentence">
        <AgedWords f={pageAge} stamp={stampNow()} lateAfterS={CONTROL_LATE_AFTER_S} late={lateSentence(view.verdict)}>{view.verdict.sentence}</AgedWords>
      </p>
      <p data-testid="morning-as-at" className="text-muted-foreground mt-2 text-sm">
        As at{" "}
        <span className="inline-block">
          <NyTime iso={asAt} />
        </span>
        <LocalTime iso={asAt} />
      </p>
      {children}
    </Card>
  );
}

export function NeedsYou({ n: { view } }: { n: NightDraw }) {
  return (
    <Card aria-labelledby="needs-h" data-testid="morning-needs">
      <CardTitle id="needs-h" icon={ListChecks}>Needs you</CardTitle>
      {view.needsYou.length > 0 ? (
        <ol className="mt-2 list-decimal space-y-2 pl-5">
          {view.needsYou.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
      ) : (
        <p className="mt-2">{view.needsNote}</p>
      )}
    </Card>
  );
}

export function Happened({ n: { r, view } }: { n: NightDraw }) {
  const calendarFailed = calendarFailure(r);
  return (
    <Card aria-labelledby="happened-h" data-testid="morning-happened">
      <CardTitle id="happened-h" icon={ClipboardList}>What happened{view.rowsAbout ? ` on ${nyStamp(view.rowsAbout)}` : ""}</CardTitle>
      <ul className="divide-border mt-3 divide-y">
        {view.rows.map((row) => (
          <Line key={row.key} line={row} testId={`morning-row-${row.key}`} />
        ))}
      </ul>
      <ul className="border-border divide-border mt-3 divide-y border-t pt-3">
        {view.oneContractTest ? <Line line={view.oneContractTest} testId="morning-one-contract" /> : null}
        <Line line={view.pages} testId="morning-alerts" />
      </ul>
      {view.backup ? (
        <p data-testid="morning-backup" className="text-muted-foreground mt-3 text-sm">
          {view.backup}
        </p>
      ) : null}
      <div className="mt-3 space-y-2 empty:hidden">
        {calendarFailed ? <ReadFailed what="Session calendar" r={calendarFailed} /> : null}
        <FailedReads r={r} />
      </div>
    </Card>
  );
}

export function TonightCard({ n: { r } }: { n: NightDraw }) {
  const tonight = tonightOf(calendarDays(r), r.atMs);
  const { chip: auto, f: autoAge } = autoOf(r.standing, r.atMs);
  const calendarFailed = calendarFailure(r);
  return (
    <Card aria-labelledby="tonight-h" data-testid="morning-tonight">
      <CardTitle id="tonight-h" icon={CalendarClock}>Tonight</CardTitle>
      <div className="mt-2 space-y-2">
        <Next tonight={tonight} />
        {calendarFailed ? <ReadFailed what="Session calendar" r={calendarFailed} /> : null}
        <p data-testid="morning-auto" className="flex flex-wrap items-center gap-2">
          <span>Automatic arming:</span>
          <Sourced f={autoAge} stamp={stampNow()} lateAfterS={CONTROL_LATE_AFTER_S}>
            <Badge tone={auto.tone} unknown={auto.unknown}>{auto.word}</Badge>
          </Sourced>
          <Link href="/switch" className="underline underline-offset-2">Open Switch</Link>
        </p>
        <ArmedNowLine read={armedNowOf(r.control, new Date(), stampNow())} stamp={stampNow()} />
      </div>
    </Card>
  );
}

/** The next session by the calendar's own rows; without them it is not known, never a weekday guess. */
function Next({ tonight }: { tonight: Tonight }) {
  if (tonight.kind === "not_known")
    return (
      <p data-testid="morning-next" className="flex flex-wrap items-center gap-2">
        <Badge tone="warn" unknown>Not known</Badge>
        <span>The session calendar could not be read for tonight.</span>
      </p>
    );
  if (tonight.kind === "running")
    return (
      <p data-testid="morning-next">
        A session is running now. It closes <NyTime iso={tonight.close} />.
      </p>
    );
  if (tonight.kind === "tonight")
    return (
      <div data-testid="morning-next">
        <p className="font-semibold">A session tonight.{tonight.halfDay ? " It is a half day." : ""}</p>
        <Hours open={tonight.open} close={tonight.close} />
      </div>
    );
  return (
    <div data-testid="morning-next">
      <p className="font-semibold">No session tonight.</p>
      {tonight.next ? (
        <>
          <p className="text-muted-foreground mt-1 text-sm">The next one{tonight.next.halfDay ? ", a half day" : ""}:</p>
          <Hours open={tonight.next.open} close={tonight.next.close} />
        </>
      ) : (
        <p className="text-muted-foreground mt-1 text-sm">The next session is not in the calendar read here.</p>
      )}
    </div>
  );
}

/** A session's open and close, each on its own line so neither breaks on a phone. */
function Hours({ open, close }: { open: string; close: string }) {
  return (
    <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Opens</dt>
      <dd><NyTime iso={open} /><LocalTime iso={open} /></dd>
      <dt className="text-muted-foreground">Closes</dt>
      <dd><NyTime iso={close} /><LocalTime iso={close} /></dd>
    </dl>
  );
}

const CLOSER: { href: string; name: string; what: string }[] = [
  { href: "/today", name: "Today", what: "the safety switches and the desk now" },
  { href: "/options", name: "Options", what: "the options desk and its day" },
  { href: "/trades", name: "Trades", what: "every closed trade" },
  { href: "/readiness", name: "Readiness", what: "the checklist and next actions" },
  { href: "/live", name: "Live", what: "positions and orders as they move" },
  { href: "/calendar", name: "Calendar", what: "the sessions ahead" },
];

/** Where the detail is. Plain links, each a full-width touch target. */
export function LookCloser() {
  return (
    <Card aria-labelledby="closer-h" data-testid="morning-closer">
      <CardTitle id="closer-h" icon={Search}>Look closer</CardTitle>
      <ul className="divide-border mt-2 divide-y">
        {CLOSER.map((c) => (
          <li key={c.href}>
            <Link href={c.href} className="flex min-h-11 flex-wrap items-center gap-x-2 py-2">
              <span className="text-primary font-semibold underline">{c.name}</span>
              <span className="text-muted-foreground text-sm">{c.what}</span>
              <PendingMark />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** From Home to the places that say more. */
export function MoreLinks() {
  return (
    <ul data-testid="home-more" className="flex flex-wrap gap-x-6">
      {[["/last-night", "What happened"], ["/trades", "Every closed trade"], ["/today", "Disarm and safety switches"]].map(([href, name]) => (
        <li key={href}>
          <Link href={href!} className="text-primary inline-flex min-h-11 items-center font-semibold underline">
            {name}
            <PendingMark />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Zones() {
  return (
    <p data-testid="morning-zones" className="text-muted-foreground text-xs">
      Times are New York time, the market&apos;s own. A time in brackets is by this device&apos;s clock. A night here is one New York trading day, from its open to its close.
    </p>
  );
}
