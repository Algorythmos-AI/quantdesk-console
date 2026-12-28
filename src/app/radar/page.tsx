import Link from "next/link";
import { headStart, Pane, When } from "@/components/pane";
import { PageTitle } from "@/components/panels";
import { OtherDays, RadarBody, RadarHead } from "@/components/radar";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CALENDAR_BACK_DAYS } from "@/lib/morning-input";
import { nyDate, nyDayBefore } from "@/lib/ny";
import { dayParam, nextSession, olderDays, radarStatus, sessionOf } from "@/lib/radar";
import { readCalendar, readCalendarAhead, readRadar } from "@/lib/reads";
import { isNoneYet } from "@/lib/sources";
import { stampNow } from "@/lib/stamp";

export const dynamic = "force-dynamic";
export const metadata = { title: "Radar" };

// The pre-market radar: the brief the owner's routine makes on each session's morning, one edition a day, as the api
// serves it by date. The page asks for one edition (today's in New York, or the day in its address) and for the
// session calendar, which says whether one was due. It only reads, and it never shows one day's edition as another's.

/** Waits for no read: the reads are started and, after a short head start, the frame is returned (components/pane.tsx). */
export default async function RadarPage({ searchParams }: { searchParams: Promise<{ day?: string | string[] }> }) {
  const asked = dayParam((await searchParams).day);
  const nowMs = stampNow();
  const today = nyDate(nowMs);
  const day = asked.kind === "day" ? asked.day : today;
  const calendars = Promise.all([readCalendarAhead(), readCalendar(nyDayBefore(nowMs, CALENDAR_BACK_DAYS), nyDayBefore(nowMs, 1))]).then((c) => c.map((r) => (r.ok ? r.data : null)));
  const reads = asked.kind === "bad" ? null : Promise.all([readRadar(day), calendars]);
  await headStart(calendars, ...(reads ? [reads] : []));
  return (
    <>
      <PageTitle title="Radar" />
      <p className="text-muted-foreground text-sm">The brief the owner&apos;s routine makes before each session. This page only shows it: it places no order and changes nothing.</p>
      {reads === null ? (
        <Card data-testid="radar-bad-day">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="warn" unknown>Not a date</Badge>
            <span>The day in this page&apos;s address is not a date, so nothing was read.</span>
          </p>
          <Link href="/radar" className="text-primary inline-flex min-h-11 items-center text-sm font-semibold underline">Today&apos;s radar</Link>
        </Card>
      ) : (
        <Pane name="Radar">
          <When p={reads}>
            {([read, [ahead = null, back = null]]) => {
              const session = sessionOf([ahead, back], day);
              const status = radarStatus({ day, today, nowMs, session, read: read.ok ? { kind: "here", asOf: read.data.asOf } : isNoneYet(read) ? { kind: "none" } : { kind: "failed" } });
              const close = ahead?.days.find((d) => d.date === today)?.close ?? null;
              return (
                <div className="space-y-4">
                  <RadarHead day={day} today={today} nowMs={nowMs} stamp={nowMs} status={status} read={read} before={olderDays(back, day)?.[0] ?? null} next={nextSession(ahead, nowMs)} over={close !== null && nowMs >= Date.parse(close)} />
                  {read.ok ? <RadarBody view={read.data} today={today} /> : null}
                </div>
              );
            }}
          </When>
        </Pane>
      )}
      <Pane name="Other days">
        <When p={calendars}>{([, back = null]) => <OtherDays day={day} today={today} older={olderDays(back, today)} />}</When>
      </Pane>
    </>
  );
}
