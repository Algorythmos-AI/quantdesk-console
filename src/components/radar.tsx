import Link from "next/link";
import type { ReactNode } from "react";
import { AgedWords, LiveAge, Sourced } from "@/components/client/ages";
import { LocalTime } from "@/components/client/local-time";
import { PendingMark } from "@/components/client/pending-mark";
import { NyTime } from "@/components/ny-time";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Explain } from "@/components/ui/explain";
import type { ApiResult } from "@/lib/api";
import { failureWords } from "@/lib/failure-words";
import { DASH, docPrice, signed } from "@/lib/format";
import { duration, freshnessOf } from "@/lib/freshness";
import { nyInstant, nyStamp } from "@/lib/ny";
import { ageAtCheckS, CHECK_MAX_AGE_H, dayWords, FIRST_READ, isDay, madeAt, type RadarStatus } from "@/lib/radar";
import type { Part, RadarName, RadarView } from "@/lib/radar-doc";
import { sourceWords, SOURCES } from "@/lib/sources";
import { cn } from "@/lib/utils";

// The parts of the radar page. Every word that came with the document is drawn as text: never as markup, never as a
// link, and always under a line that says whose words they are.

/** Past this the page has not been drawn again as it should have been, and "on time" or "not due" may no longer hold. */
const DRAW_LATE_AFTER_S = 60;
const WORDS = "whitespace-pre-line [overflow-wrap:anywhere]";
export const radarHref = (day: string) => `/radar?day=${day}`;
const LINK = "text-primary inline-flex min-h-11 items-center text-sm font-semibold underline";

// "Blocks nothing" is true while options-clone leaves its radar_avoid and radar_risk gates unset (universe.py): change
// the sentence with them.
const AVOID_WORDS = "The radar's opinion. This list blocks nothing on the desk.";

/** A figure the document does not give, or that could not be read: a dash, and said in words to a screen reader. */
const NotGiven = () => (
  <>
    <span aria-hidden>{DASH}</span>
    <span className="sr-only">not given</span>
  </>
);
const Price = ({ v }: { v: number | null }) => (v === null ? <NotGiven /> : <>{docPrice(v)}</>);
const Move = ({ v, tail = "%" }: { v: number | null; tail?: string }) => (v === null ? <NotGiven /> : <>{signed(v)}{tail}</>);

/** The year of a date that is not in the edition's own year: a day and a month alone would read as this year's. */
const OtherYear = ({ of, day }: { of: string | null; day: string }) => (of === null || of.slice(0, 4) === day.slice(0, 4) ? null : <strong> · in {of.slice(0, 4)}</strong>);

function Cut({ n }: { n: number }) {
  return n > 0 ? <p data-testid="radar-cut" className="text-warn mt-2 text-xs font-semibold">{n} more in the document {n === 1 ? "is" : "are"} not drawn here.</p> : null;
}
const None = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground mt-2 text-sm">{children}</p>;

/** Where a reader goes from an edition that is not there. */
function LastBefore({ day }: { day: string | null }) {
  return day === null ? null : (
    <Link href={radarHref(day)} data-testid="radar-before" className={LINK}>
      Open the radar of {nyStamp(day)}
      <PendingMark />
    </Link>
  );
}

/** The head of the page: which day, whether its edition is there and in time, how old it is, and what it lacks. */
export function RadarHead({ day, today, nowMs, stamp, status, read, before, next, over }: { day: string; today: string; nowMs: number; stamp: number; status: RadarStatus; read: ApiResult<RadarView>; before: string | null; next: string | null; over: boolean }) {
  const isToday = day === today;
  const view = read.ok ? read.data : null;
  const made = view ? madeAt(view.asOf, nowMs) : null;
  const atCheck = made === null ? null : ageAtCheckS(day, made);
  const drawn = freshnessOf({ ageS: 0, lateAfterS: DRAW_LATE_AFTER_S });
  const badge = <Badge tone={status.tone} unknown={status.unknown} size="md">{status.word}</Badge>;
  const nextDue = next === null ? null : new Date(nyInstant(next, ...FIRST_READ)).toISOString();
  return (
    <Card aria-labelledby="radar-h" data-testid="radar-head" data-state={status.state} data-day={day}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="radar-h" className="text-base font-semibold">{isToday ? "Today's radar" : "Radar"} for {dayWords(day, today)}</h2>
        {isToday ? null : <Badge tone="warn" size="md">{day < today ? "Older radar, not today's" : "A day to come"}</Badge>}
        {isToday ? <Sourced f={drawn} stamp={stamp} lateAfterS={DRAW_LATE_AFTER_S}>{badge}</Sourced> : badge}
      </div>
      <p data-testid="radar-sentence" className="mt-2 text-sm">
        <AgedWords f={isToday ? drawn : null} stamp={stamp} lateAfterS={DRAW_LATE_AFTER_S} late="This page has not been drawn again for over a minute, so what it says of today may no longer hold. Load it again.">
          {status.sentence}{!read.ok && status.state === "not_known" && read.code !== "NO_EDITION" ? ` ${read.reason === "not_found" ? "The api answered, but not in the way it says it holds none." : failureWords(read)}` : ""}
        </AgedWords>
      </p>

      {view ? (
        <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-muted-foreground">Made</dt>
          <dd data-testid="radar-made">
            {made === null ? <Badge tone="warn" unknown>Not known</Badge> : <><NyTime iso={new Date(made).toISOString()} /><LocalTime iso={new Date(made).toISOString()} />, <LiveAge ageS={Math.max(0, Math.round((nowMs - made) / 1000))} stamp={stamp} /></>}
          </dd>
          {atCheck !== null && atCheck >= 0 && status.state !== "closed_day" ? (
            <>
              <dt className="text-muted-foreground">Age at the 08:55 check</dt>
              <dd>{duration(atCheck)}; the check allows {CHECK_MAX_AGE_H} h</dd>
            </>
          ) : null}
        </dl>
      ) : status.state === "missing" || status.state === "awaited" ? (
        <p className="text-muted-foreground mt-2 text-sm">{sourceWords(SOURCES.radar)}</p>
      ) : null}

      {view ? <Lacks view={view} /> : null}

      {isToday && (over || status.state === "none_due") ? (
        <p data-testid="radar-next" className="mt-3 text-sm">
          {over ? "Today's session has closed. " : ""}
          {next !== null && nextDue !== null ? <>The next session is {nyStamp(next)}. Its radar is due by <NyTime iso={nextDue} /><LocalTime iso={nextDue} />.</> : "The next session is not known: the calendar does not say."}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-x-6">
        {view ? null : <LastBefore day={before} />}
        {isToday ? null : <Link href="/radar" className={LINK}>Today&apos;s radar<PendingMark /></Link>}
        <a href="#radar-days" className={LINK}>Other days</a>
      </div>
    </Card>
  );
}

/** What the edition does not carry, and what in it could not be read: said at the top, never left to be noticed. */
function Lacks({ view }: { view: RadarView }) {
  const last = view.absent.at(-1);
  const list = view.absent.length > 1 ? `${view.absent.slice(0, -1).join(", ")} and ${last}` : last;
  const rows = [
    list ? `Not in this radar: ${list}. That does not mean there was nothing to say.` : null,
    view.repeated.length > 0 ? `Listed more than once, so check which row you read: ${view.repeated.slice(0, 10).join(", ")}${view.repeated.length > 10 ? " and more" : ""}.` : null,
    view.badFigures > 0 ? `${view.badFigures} ${view.badFigures === 1 ? "figure in it cannot be right and is" : "figures in it cannot be right and are"} not shown.` : null,
  ].filter((x): x is string => x !== null);
  return rows.length === 0 ? null : (
    <ul data-testid="radar-lacks" className="border-warn/70 bg-warn-bg/30 rounded-card mt-3 space-y-1 border border-dashed p-3 text-sm [overflow-wrap:anywhere]">
      {rows.map((r) => <li key={r}>{r}</li>)}
    </ul>
  );
}

const MOOD = { "risk-on": "Risk on", neutral: "Neutral", "risk-off": "Risk off" } as const;

/** Everything in the edition, in the order it is read before a session. */
export function RadarBody({ view, today }: { view: RadarView; today: string }) {
  const mood = view.regimeWord !== null || view.regime !== null;
  return (
    <div data-testid="radar-body" className="space-y-4">
      <p className="text-muted-foreground text-xs">
        From here down the words and figures are the radar&apos;s own, for {dayWords(view.day, today)}. This page does not check them, and they do not move with the market. On a session day the options clone compares some of the prices at 08:55 New York; what it found is not shown here.
      </p>
      <p data-testid="radar-prices" className="text-sm [overflow-wrap:anywhere]">{view.pricesAsOf ? `Its prices, in its own words: “${view.pricesAsOf}”` : "It does not say when its prices are from."}</p>
      {view.title ? <p data-testid="radar-title" className="text-sm font-semibold [overflow-wrap:anywhere]">{view.title}</p> : null}
      {view.summary !== null || mood || view.gauges !== null ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2 lg:items-start">
          {view.summary !== null ? (
            <Card aria-labelledby="radar-sum-h" data-testid="radar-summary">
              <CardTitle id="radar-sum-h">Summary</CardTitle>
              <p className={cn("mt-2 max-w-prose text-sm leading-6", WORDS)}>{view.summary}</p>
            </Card>
          ) : null}
          {mood || view.gauges !== null ? (
            <Card aria-labelledby="radar-mood-h" data-testid="radar-mood">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle id="radar-mood-h">The market&apos;s mood</CardTitle>
                {view.regimeWord ? <Badge tone="info">{MOOD[view.regimeWord]}</Badge> : null}
              </div>
              {view.regime ? <p className={cn("mt-2 max-w-prose text-sm leading-6", WORDS)}>{view.regime}</p> : null}
              {view.gauges ? <Gauges gauges={view.gauges} /> : null}
            </Card>
          ) : null}
        </div>
      ) : null}
      {view.names ? <Names names={view.names} /> : null}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 empty:hidden lg:grid-cols-2 lg:items-start">
        {view.lists ? <Lists lists={view.lists} /> : null}
        {view.avoid ? <Avoid avoid={view.avoid} /> : null}
        {view.calendar ? <Events calendar={view.calendar} day={view.day} /> : null}
        {view.scorecard ? <Scorecard view={view} scorecard={view.scorecard} /> : null}
      </div>
      {view.footnote || view.namesReport ? (
        <div data-testid="radar-foot" className="text-muted-foreground space-y-2 text-xs">
          {view.footnote ? <p className={cn("max-w-prose", WORDS)}>{view.footnote}</p> : null}
          {view.namesReport ? <p>This radar names a fuller report on another site. The console does not open addresses that come inside a document.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function Gauges({ gauges }: { gauges: NonNullable<RadarView["gauges"]> }) {
  if (gauges.rows.length === 0) return <None>It lists no gauges.</None>;
  return (
    <>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {gauges.rows.map((g, i) => {
          const good = g.change === null || Math.abs(g.change) < 0.005 || g.better === null ? null : g.change > 0 === (g.better === "up");
          return (
            <div key={i} className="bg-inset border-border rounded-card min-w-0 border p-2 [overflow-wrap:anywhere]">
              <dt className="eyebrow">{g.label}</dt>
              <dd className="font-mono text-sm font-semibold tabular-nums">{g.value ?? <NotGiven />}</dd>
              {g.change !== null ? <dd className="text-muted-foreground text-xs tabular-nums">{signed(g.change)}{g.unit === "pct" ? "%" : g.unit === "pts" ? " pts" : ""}{good === null ? "" : good ? ", for the better" : ", for the worse"}</dd> : null}
              {g.note ? <dd className="text-muted-foreground text-xs">{g.note}</dd> : null}
            </div>
          );
        })}
      </dl>
      <Cut n={gauges.cut} />
    </>
  );
}

const cell = "p-2 align-top tabular-nums";
const WIDE = "max-sm:hidden";

/** The names, in the radar's own order: the figures in columns, and under each its reason and the rest folded away. */
function Names({ names }: { names: Part<RadarName> }) {
  const n = names.rows.length + names.cut;
  return (
    <Card aria-labelledby="radar-names-h" data-testid="radar-names">
      <CardTitle id="radar-names-h">Names ({n})</CardTitle>
      <p className="text-muted-foreground mt-1 text-sm">A name here is not a trade and not an order. The options clone does not trade from this list: it takes its names from the options edition.</p>
      {n === 0 ? (
        <None>It lists no names.</None>
      ) : (
        <div className="mt-3">
        <ScrollBox label="The radar's names">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">The radar&apos;s names with the prices it gives</caption>
            <thead className="bg-muted text-xs">
              <tr>
                <th scope="col" className="p-2">Name</th>
                <th scope="col" className="p-2 text-right">Its price</th>
                <th scope="col" className="p-2 text-right">Change</th>
                <th scope="col" className={cn("p-2 text-right", WIDE)}>Support</th>
                <th scope="col" className={cn("p-2 text-right", WIDE)}>Resistance</th>
                <th scope="col" className={cn("p-2", WIDE)}>Stance</th>
              </tr>
            </thead>
            {keyed(names.rows).map(([key, t]) => <NameRows key={key} t={t} />)}
          </table>
        </ScrollBox>
        </div>
      )}
      <Cut n={names.cut} />
    </Card>
  );
}

/** Each name's own key, its symbol: a newer edition may order them anew, and an opened row must stay that name's. */
function keyed(rows: RadarName[]): [string, RadarName][] {
  const seen = new Map<string, number>();
  return rows.map((t) => {
    const n = (seen.get(t.symbol) ?? 0) + 1;
    seen.set(t.symbol, n);
    return [`${t.symbol} ${n}`, t];
  });
}

function NameRows({ t }: { t: RadarName }) {
  const rest = t.more.length > 0 || t.notes.rows.length > 0 || t.lists.rows.length > 0;
  return (
    <tbody data-testid="radar-name" className="border-border border-t">
      <tr>
        <th scope="row" className="p-2 text-left align-top font-normal [overflow-wrap:anywhere]">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold">{t.symbol}</span>
            {t.tag === "new" ? <Badge tone="info">New</Badge> : t.tag === "risk" ? <Badge tone="warn">Risk</Badge> : null}
          </span>
          {t.company ? <span className="text-muted-foreground block text-xs">{t.company}</span> : null}
        </th>
        <td className={cn(cell, "text-right font-mono")}><Price v={t.price} /></td>
        <td className={cn(cell, "text-right font-mono")}><Move v={t.changePct} /></td>
        <td className={cn(cell, "text-right font-mono", WIDE)}><Price v={t.support} /></td>
        <td className={cn(cell, "text-right font-mono", WIDE)}><Price v={t.resistance} /></td>
        <td className={cn(cell, "[overflow-wrap:anywhere]", WIDE)}>{t.stance ?? <NotGiven />}</td>
      </tr>
      <tr>
        <td colSpan={6} className="px-2 pb-2">
          <p className="text-muted-foreground text-xs sm:hidden [overflow-wrap:anywhere]">
            Support <Price v={t.support} /> · Resistance <Price v={t.resistance} />{t.stance ? ` · ${t.stance}` : ""}
          </p>
          {t.why ? <p className={cn("max-w-prose text-sm", WORDS)}>{t.why}</p> : null}
          {rest ? (
            <Explain className="mt-1" summary={<>More<span className="sr-only"> on {t.symbol}</span></>}>
              {t.lists.rows.length > 0 ? <p className="text-sm [overflow-wrap:anywhere]"><span className="text-muted-foreground">On:</span> {t.lists.rows.join(", ")}</p> : null}
              <Cut n={t.lists.cut} />
              {t.more.length > 0 ? (
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  {t.more.map((m) => (
                    <div key={m.label} className="min-w-0">
                      <dt className="text-muted-foreground text-xs">{m.label}</dt>
                      <dd className="font-mono tabular-nums">{m.text}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {t.notes.rows.length > 0 ? (
                <ul className="mt-2 space-y-2">
                  {t.notes.rows.map((x, i) => (
                    <li key={i} className={cn("max-w-prose text-sm", WORDS)}>
                      {x.label ? <strong>{x.label}: </strong> : null}
                      {x.text ?? "(no text)"}
                      <span className="text-muted-foreground block text-xs">
                        {[x.source ? `Source: ${x.source}` : "No source given", x.date, x.confidence ? `${x.confidence} confidence` : null].filter(Boolean).join(" · ")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Cut n={t.notes.cut} />
            </Explain>
          ) : null}
        </td>
      </tr>
    </tbody>
  );
}

function Lists({ lists }: { lists: NonNullable<RadarView["lists"]> }) {
  return (
    <Card aria-labelledby="radar-lists-h" data-testid="radar-lists">
      <CardTitle id="radar-lists-h">Lists</CardTitle>
      {lists.rows.length === 0 ? <None>It names no lists.</None> : null}
      <ul className="divide-border mt-2 divide-y">
        {lists.rows.map((l, i) => (
          <li key={i} className="space-y-1 py-2 text-sm [overflow-wrap:anywhere]">
            <h3 className="font-semibold">{l.name}</h3>
            <p className="font-mono">{l.symbols === null ? "Its names are not given" : l.symbols.rows.length === 0 ? "No names on it" : l.symbols.rows.join(", ")}</p>
            {l.symbols ? <Cut n={l.symbols.cut} /> : null}
            {l.note ? <p className={cn("text-muted-foreground", WORDS)}>{l.note}</p> : null}
          </li>
        ))}
      </ul>
      <Cut n={lists.cut} />
    </Card>
  );
}

function Avoid({ avoid }: { avoid: NonNullable<RadarView["avoid"]> }) {
  return (
    <Card aria-labelledby="radar-avoid-h" data-testid="radar-avoid">
      <CardTitle id="radar-avoid-h">Names it says to avoid</CardTitle>
      <p className="text-muted-foreground mt-1 text-sm">{AVOID_WORDS}</p>
      {avoid.rows.length === 0 ? <None>It names none.</None> : null}
      <ul className="divide-border mt-2 divide-y">
        {avoid.rows.map((a, i) => (
          <li key={i} className="py-2 text-sm [overflow-wrap:anywhere]">
            <span className="font-semibold">{a.symbols ?? "(no name)"}</span>
            {a.price ? <span className="text-muted-foreground"> · {a.price}</span> : null}
            {a.why ? <p className={WORDS}>{a.why}</p> : null}
          </li>
        ))}
      </ul>
      <Cut n={avoid.cut} />
    </Card>
  );
}

const KIND: Record<string, string> = { macro: "Economy", earnings: "Earnings", holiday: "Holiday", other: "Other" };
const IMPACT = { high: { tone: "warn", word: "High impact" }, medium: { tone: "info", word: "Medium impact" }, low: { tone: "neutral", word: "Low impact" } } as const;

function Events({ calendar, day }: { calendar: NonNullable<RadarView["calendar"]>; day: string }) {
  return (
    <Card aria-labelledby="radar-cal-h" data-testid="radar-calendar">
      <CardTitle id="radar-cal-h">What is coming</CardTitle>
      <p className="text-muted-foreground mt-1 text-sm">The radar&apos;s own list of events. Session days are on the <Link href="/calendar" className="text-primary underline">Calendar<PendingMark /></Link> page.</p>
      {calendar.rows.length === 0 ? <None>It lists no events.</None> : null}
      <ul className="divide-border mt-2 divide-y">
        {calendar.rows.map((e, i) => (
          <li key={i} className="py-2 text-sm [overflow-wrap:anywhere]">
            <p className="text-muted-foreground text-xs">
              {e.at !== null ? <><NyTime iso={e.at} /><LocalTime iso={e.at} /></> : <>{e.day === null ? "Date not readable" : <NyTime iso={e.day} />}, {e.timeUnread ? "time not readable" : "no time given"}</>}
              <OtherYear of={e.day} day={day} />
              {e.day !== null && e.day < day ? <strong> · before this radar&apos;s day</strong> : null}
            </p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{e.label}</span>
              {e.kind ? <span className="text-muted-foreground">{KIND[e.kind] ?? e.kind}</span> : null}
              {e.impact ? <Badge tone={IMPACT[e.impact].tone}>{IMPACT[e.impact].word}</Badge> : null}
            </p>
          </li>
        ))}
      </ul>
      <Cut n={calendar.cut} />
    </Card>
  );
}

function Scorecard({ view, scorecard }: { view: RadarView; scorecard: NonNullable<RadarView["scorecard"]> }) {
  return (
    <Card aria-labelledby="radar-score-h" data-testid="radar-scorecard">
      <CardTitle id="radar-score-h">How its lists did</CardTitle>
      <p className="text-muted-foreground mt-1 text-sm">
        The radar marking itself{view.scorecardDay ? <>, for <NyTime iso={view.scorecardDay} /><OtherYear of={view.scorecardDay} day={view.day} /></> : view.scorecardDayUnread ? ", for a session whose date cannot be read" : ", for a session it does not name"}. These are not the desk&apos;s trades.
      </p>
      {scorecard.rows.length === 0 ? <None>It scores no lists.</None> : null}
      <ul className="divide-border mt-2 divide-y">
        {scorecard.rows.map((s, i) => (
          <li key={i} className="py-2 text-sm [overflow-wrap:anywhere]">
            <h3 className="font-semibold">{s.list}</h3>
            <p className="tabular-nums">
              Average move <Move v={s.avg} />
              {s.benchmarkMove !== null ? <>, against <Move v={s.benchmarkMove} /> for {s.benchmark ?? "its benchmark"}</> : null}
              {s.hits ? <> · {s.hits.n} of {s.hits.of}{s.hitLabel ? ` ${s.hitLabel}` : " hit"}</> : null}
            </p>
          </li>
        ))}
      </ul>
      <Cut n={scorecard.cut} />
    </Card>
  );
}

/**
 * The way to another day: the last sessions by the calendar, and any date at all. The api has no list of the editions
 * it holds, so a day here is one that had a session, and whether its radar is stored is seen when it is opened.
 */
export function OtherDays({ day, today, older }: { day: string; today: string; older: string[] | null }) {
  return (
    <Card id="radar-days" aria-labelledby="radar-days-h" data-testid="radar-days" className="scroll-mt-4">
      <CardTitle id="radar-days-h">Other days</CardTitle>
      {older === null ? (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="warn" unknown>Not known</Badge>
          <span>The last session days could not be read. Any date can still be opened below.</span>
        </p>
      ) : older.length === 0 ? (
        <None>The calendar holds no earlier session day.</None>
      ) : (
        <>
          <p className="text-muted-foreground mt-1 text-sm">The last session days. Whether a day&apos;s radar is stored is seen when it is opened.</p>
          <ul className="mt-1 flex flex-wrap gap-x-6">
            {older.map((d) => (
              <li key={d}>
                <Link href={radarHref(d)} aria-current={d === day ? "page" : undefined} className={cn(LINK, d === day && "no-underline")}>
                  {nyStamp(d)}{d === day ? " (shown)" : ""}
                  <PendingMark />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <form action="/radar" method="get" className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="text-muted-foreground block">Any day</span>
          <input type="date" name="day" required max={today} defaultValue={isDay(day) && day <= today ? day : today} className="border-border bg-card mt-1 min-h-11 rounded-md border px-3 dark:[color-scheme:dark]" />
        </label>
        <button type="submit" className="border-border bg-card hover:bg-muted min-h-11 rounded-md border px-4 text-sm font-medium">Open</button>
      </form>
    </Card>
  );
}
