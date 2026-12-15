import { SessionBars } from "@/components/charts";
import { NotReported, PageTitle, ReadFailed, Skipped } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Card, CardTitle } from "@/components/ui/card";
import { num, words } from "@/lib/format";
import { label } from "@/lib/safety";
import { readReports, type ReportKind } from "@/lib/reads";
import { SOURCES } from "@/lib/sources";
import type { Report } from "@/lib/types";
import { NyTime } from "@/components/ny-time";

/** The newest report of each engine. */
export function newestByEngine(reports: readonly Report[]): [string, Report][] {
  const best = new Map<string, Report>();
  for (const r of reports) {
    const k = r.engine ?? "all";
    const cur = best.get(k);
    if (!cur || r.asOf > cur.asOf) best.set(k, r);
  }
  return [...best.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
}

const show = (v: number | string | null | undefined): string => (v === null || v === undefined ? "not reported" : typeof v === "number" ? num(v, Number.isInteger(v) ? 0 : 3) : words(v));

/** One report: the newest day's figures, and the first figure that has at least two days, as bars by day. */
export function ReportCard({ engine, report, title }: { engine: string; report: Report; title: string }) {
  const days = [...report.days].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const newest = days.at(-1);
  const names = newest ? Object.keys(newest.values) : [];
  const summaryNames = Object.keys(report.summary);
  const figure = names.find((n) => days.filter((d) => typeof d.values[n] === "number").length >= 2);
  const points = figure ? days.flatMap((d) => (typeof d.values[figure] === "number" ? [{ session: d.day, value: d.values[figure] as number }] : [])) : [];
  const id = `rep-${title}-${engine}`.replaceAll(" ", "-");
  return (
    <Card aria-labelledby={id} data-testid={`report-${engine}`}>
      <CardTitle id={id}>
        {title}: {engine === "all" ? "all engines" : label(engine)}
        {newest ? ` · day ${newest.day}` : ""}
      </CardTitle>
      <p className="text-muted-foreground text-xs">
        {days.length} {days.length === 1 ? "day" : "days"}, report made <NyTime iso={report.asOf} />
      </p>
      {names.length + summaryNames.length === 0 ? (
        <p className="mt-2 text-sm">The report carries no figures.</p>
      ) : (
        <ScrollBox label={`${title} figures, ${engine}`}>
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-xs">
              <tr><th scope="col" className="p-2">Figure</th><th scope="col" className="p-2">Value</th></tr>
            </thead>
            <tbody>
              {names.map((n) => (
                <tr key={n} className="border-border border-t"><th scope="row" className="p-2 font-normal">{words(n)}</th><td className="p-2 tabular-nums">{show(newest?.values[n])}</td></tr>
              ))}
              {summaryNames.map((n) => (
                <tr key={`s-${n}`} className="border-border border-t"><th scope="row" className="p-2 font-normal">{words(n)} (whole report)</th><td className="p-2 tabular-nums">{show(report.summary[n])}</td></tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
      )}
      {figure && points.length >= 2 ? (
        <div className="mt-3">
          <p className="text-sm font-medium">{words(figure)} by day</p>
          <SessionBars title={words(figure)} points={points} />
        </div>
      ) : null}
    </Card>
  );
}

/** The api's research report for TCA or drift, per engine. */
export async function ReportPage({ kind, title, intro }: { kind: ReportKind; title: string; intro: string }) {
  const r = await readReports(kind);
  const newest = r.ok ? newestByEngine(r.data.rows) : [];
  return (
    <>
      <PageTitle title={title} />
      <p className="text-muted-foreground text-sm">{intro}</p>
      {!r.ok ? <ReadFailed what={title} r={r} source={SOURCES[kind]} /> : null}
      {r.ok ? <Skipped n={r.data.skipped} /> : null}
      {r.ok && newest.length === 0 ? <NotReported what={title} why="No report has been sent to the api yet." source={SOURCES[kind]} last={null} /> : null}
      {newest.map(([engine, rep]) => (
        <ReportCard key={engine} engine={engine} report={rep} title={title} />
      ))}
    </>
  );
}
