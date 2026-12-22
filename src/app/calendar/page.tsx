import { NotReported, PageTitle, ReadFailed, StatusBadge } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Explain } from "@/components/ui/explain";
import { loadDesk } from "@/lib/desk-data";
import { beforeClose, EXEC_LIMITS } from "@/lib/exec-limits";
import { words } from "@/lib/format";
import { checkReading } from "@/lib/health";
import { nyDate, nyTime } from "@/lib/ny";
import { occExpiry } from "@/lib/options-day";
import { label } from "@/lib/safety";
import { readCalendar } from "@/lib/reads";
import { isNoneYet, SOURCES } from "@/lib/sources";
import { accountLine, accountRows } from "@/lib/snapshot-rows";
import { stampNow } from "@/lib/stamp";
import { NyTime } from "@/components/ny-time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Calendar" };

const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long" });
const CLOSES = [
  { kind: "Full day", close: "16:00" },
  { kind: "Half day", close: "13:00" },
] as const;

/** The open or close as New York HH:MM, whatever offset the calendar writes it in; null when it cannot be read. */
const hhmm = (ts: string | null): string | null => (ts && Number.isFinite(Date.parse(ts)) ? nyTime(ts).slice(0, 5) : null);
const DAYS_AHEAD = 14;
const weekdayShort = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short" });
/** A calendar date's weekday: the date is a New York date, read at noon UTC so no zone moves it to another day. */
const dayName = (date: string) => weekdayShort.format(new Date(`${date}T12:00:00Z`));

/**
 * Session days, half days and expiry days. The session calendar is market-data's, relayed by the api's `GET /calendar`;
 * when it cannot be read, no open, close, holiday or half day is drawn from a guess. Also shown: market-data's own
 * calendar check, the expiry of each contract held, and execution's expiry-day times.
 */
export default async function CalendarPage() {
  // The desk and the calendar are read together: the days asked for are counted from this draw's own time.
  const nowMs = stampNow();
  const today = nyDate(nowMs);
  const until = nyDate(nowMs + DAYS_AHEAD * 86_400_000);
  const [d, calendar] = await Promise.all([loadDesk(), readCalendar(today, until)]);
  const todayRow = calendar.ok ? calendar.data.days.find((x) => x.date === today) : undefined;
  const todayClose = hhmm(todayRow?.close ?? null);
  const md = d.health.ok ? d.health.data.services.find((s) => s.service === "market-data") : undefined;
  // A service that is not ok (STALE, CONTRACT_MISMATCH, down) still carries its last checks: never read as OK (rule 7).
  const cal = md ? checkReading(md, "calendar") : null;
  // Every account's row of every engine, never only the first: a contract held on a second account expires too.
  const held = d.engines.flatMap((e) => {
    const { rows } = accountRows(d.snapshots[e]);
    return rows.flatMap((snap) => snap.state.positions.filter((p) => p.occ).map((p) => ({ engine: e, name: accountLine(e, snap, rows), account: snap.account_ref, occ: p.occ!, expiry: occExpiry(p.occ) })));
  });
  // Engines whose contracts are not known: a read that failed, or an account row that could not be read. Never "none held".
  const notKnown = d.engines.filter((e) => {
    const r = d.snapshots[e];
    return !r || (!r.ok && !isNoneYet(r)) || (r.ok && r.data.skipped > 0);
  });
  const rules = [
    { what: "No new openings in a contract that expires today", min: EXEC_LIMITS.optionNoOpenBeforeCloseMin },
    { what: "Every contract expiring today is flattened", min: EXEC_LIMITS.optionFlatBeforeCloseMin },
    { what: "Do-not-exercise sent on anything still held", min: EXEC_LIMITS.optionDneBeforeCloseMin },
    { what: "Flat on every position (intraday only)", min: EXEC_LIMITS.flatBeforeCloseMin },
  ];
  return (
    <>
      <PageTitle title="Calendar" />
      <p className="text-muted-foreground text-sm">
        Session days, half days and expiry days, from market-data&apos;s calendar as the api relays it. When it cannot be read, this page draws no open, close, holiday or half day.
      </p>

      <Card aria-labelledby="today-h" data-testid="calendar-today">
        <CardTitle id="today-h">Today in New York</CardTitle>
        <p className="mt-2 text-sm"><strong>{weekday.format(new Date(nowMs))} {today}</strong></p>
        <div className="mt-2" data-testid="calendar-session">
          {!calendar.ok ? (
            calendar.status === 503 ? (
              <NotReported
                what="Whether the market opens today, and its close"
                why={`market-data has no calendar to give (${words(calendar.code ?? "CALENDAR_UNAVAILABLE")}).`}
                source={{ what: "the session calendar", sender: "market-data (its /calendar route, relayed by the api)", phase: "P2 market data on the host" }}
              />
            ) : (
              <ReadFailed what="Calendar" r={calendar} />
            )
          ) : !todayRow ? (
            <Badge tone="warn" unknown>Today is not in the calendar&apos;s answer</Badge>
          ) : todayRow.open === null ? (
            <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone="neutral">Closed today</Badge> No session in New York today.</p>
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={todayRow.half_day ? "warn" : "info"}>{todayRow.half_day ? "Half day" : "Open today"}</Badge>
              {hhmm(todayRow.open)} to {todayClose} New York
              {todayClose ? <span className="text-muted-foreground">· options flat by {beforeClose(todayClose, EXEC_LIMITS.optionFlatBeforeCloseMin)}, do-not-exercise by {beforeClose(todayClose, EXEC_LIMITS.optionDneBeforeCloseMin)}</span> : null}
            </p>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm" data-testid="calendar-check">
          market-data&apos;s calendar check:{" "}
          {!d.health.ok ? (
            <ReadFailed what="Health" r={d.health} source={SOURCES["market-data"]} />
          ) : !md ? (
            <Badge tone="neutral" unknown>market-data has not reported</Badge>
          ) : !cal || cal.kind === "missing" ? (
            <Badge tone="neutral" unknown>Not reported</Badge>
          ) : cal.kind === "unknown" ? (
            <>
              <Badge tone="warn" unknown>{cal.words}</Badge>
              <span className="text-muted-foreground text-xs">last said {cal.last.status === "ok" ? "OK" : cal.last.status}{cal.last.code ? `, ${words(cal.last.code)}` : ""}</span>
            </>
          ) : (
            <>
              <StatusBadge s={cal.status} />
              {cal.code ? <span className="text-muted-foreground">{words(cal.code)}</span> : null}
            </>
          )}
        </div>
        <p className="text-muted-foreground mt-1 text-xs">Execution refuses every entry on a day its calendar does not cover (CALENDAR_NOT_COVERED), so a missing calendar stops trading; it never lets it through.</p>
      </Card>

      {calendar.ok ? (
        <Card aria-labelledby="next-h" data-testid="calendar-days">
          <CardTitle id="next-h">The week ahead</CardTitle>
          {/* The week ahead at a glance: today marked, a half day and a closed day said in words beside their colour. */}
          <ol aria-label="The week ahead" data-testid="calendar-week" className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-7">
            {calendar.data.days.slice(0, 7).map((x) => (
              <li key={x.date} aria-current={x.date === today ? "date" : undefined} className={`bg-inset border-border rounded-card min-w-0 border p-2 ${x.date === today ? "border-info ring-info/40 ring-2" : ""}`}>
                <p className="eyebrow">{x.date === today ? "Today" : dayName(x.date)}</p>
                <p className="font-mono text-sm tabular-nums">{x.date.slice(5)}</p>
                <p className="mt-1">{x.open === null ? <Badge tone="neutral">Closed</Badge> : x.half_day ? <Badge tone="warn">Half day</Badge> : <Badge tone="info">Open</Badge>}</p>
                {x.open !== null ? <p className="text-muted-foreground mt-1 font-mono text-xs tabular-nums">to {hhmm(x.close) ?? "—"}</p> : null}
              </li>
            ))}
          </ol>
          <Explain className="mt-3" summary={`All ${calendar.data.days.length} days as a table`}>
          <ScrollBox label="Session days">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Date</th><th scope="col" className="p-2">Session</th><th scope="col" className="p-2">Open</th><th scope="col" className="p-2">Close</th></tr></thead>
              <tbody>
                {calendar.data.days.map((x) => (
                  <tr key={x.date} className="border-border border-t" data-testid="calendar-day">
                    <th scope="row" className="p-2 font-normal tabular-nums">{x.date}</th>
                    <td className="p-2">{x.open === null ? "Closed" : x.half_day ? <Badge tone="warn">Half day</Badge> : "Full day"}</td>
                    <td className="p-2 tabular-nums">{hhmm(x.open) ?? "—"}</td>
                    <td className="p-2 tabular-nums">{hhmm(x.close) ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
          </Explain>
          <p className="text-muted-foreground mt-2 text-xs">market-data fetched this calendar at <NyTime iso={calendar.data.as_of} />.</p>
        </Card>
      ) : null}

      <Card aria-labelledby="exp-h" data-testid="calendar-expiry">
        <CardTitle id="exp-h">Expiry days</CardTitle>
        {notKnown.length > 0 ? (
          <p data-testid="calendar-held-unknown" className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="warn" unknown>Not known</Badge>
            <span>What {notKnown.map(label).join(" and ")} {notKnown.length === 1 ? "holds" : "hold"} is not known: its snapshot, or an account row of it, could not be read. An expiry there may not be listed.</span>
          </p>
        ) : null}
        {held.length === 0 ? (
          notKnown.length > 0 ? null : <p className="text-muted-foreground mt-2 text-sm">No contract is held (from the engines&apos; snapshots), so no expiry applies now. The clone buys the nearest expiry, at most 7 days out (its universe config), so a contract it holds often expires the same day.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {held.map((h) => (
              <li key={`${h.engine}-${h.account}-${h.occ}`} className="flex flex-wrap items-center gap-2">
                <span>{h.name} · {h.occ}</span>
                {h.expiry === today ? <Badge tone="warn">Expires today</Badge> : <Badge tone="neutral">Expires {h.expiry ?? "unknown"}</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card aria-labelledby="rules-h" data-testid="calendar-rules">
        <CardTitle id="rules-h">Expiry-day and close times, New York</CardTitle>
        <ScrollBox label="Expiry-day times">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Rule</th>{CLOSES.map((c) => <th key={c.kind} scope="col" className="p-2">{c.kind} (close {c.close})</th>)}</tr></thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.what} className="border-border border-t">
                  <th scope="row" className="p-2 font-normal">{r.what}</th>
                  {CLOSES.map((c) => <td key={c.kind} className="p-2 tabular-nums">{beforeClose(c.close, r.min)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
        <p className="text-muted-foreground mt-2 text-xs">Measured back from the session&apos;s close by execution (<code>risk/limits.py</code>). Which close applies on a given day is the calendar&apos;s answer.</p>
      </Card>
    </>
  );
}
