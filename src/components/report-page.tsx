import { SessionBars } from "@/components/charts";
import { NotReported, PageTitle, ReadFailed, Skipped } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Card, CardTitle } from "@/components/ui/card";
import { num, words } from "@/lib/format";
import { label } from "@/lib/safety";
import { readReports } from "@/lib/reads";
import type { Report } from "@/lib/types";

/** The api's research report for TCA or drift, per engine: the newest session's figures, and one figure across sessions. */
export async function ReportPage({ kind, title, intro }: { kind: "tca" | "drift"; title: string; intro: string }) {
  const r = await readReports(kind);
  const byEngine = new Map<string, Report[]>();
  if (r.ok) {
    for (const rep of r.data.rows) {
      const k = rep.engine ?? "all";
      byEngine.set(k, [...(byEngine.get(k) ?? []), rep]);
    }
  }
  return (
    <>
      <PageTitle title={title} />
      <p className="text-muted-foreground text-sm">{intro}</p>
      {!r.ok ? <ReadFailed what={title} r={r} /> : null}
      {r.ok ? <Skipped n={r.data.skipped} /> : null}
      {r.ok && byEngine.size === 0 ? <NotReported what={title} why="No report has been sent to the api yet." /> : null}
      {[...byEngine.entries()].sort().map(([engine, reps]) => {
        const sorted = [...reps].sort((a, b) => (a.session < b.session ? -1 : 1));
        const newest = sorted.at(-1)!;
        const names = Object.keys(newest.metrics);
        const figure = names.find((n) => sorted.filter((x) => typeof x.metrics[n] === "number").length >= 2);
        const points = figure ? sorted.flatMap((x) => (typeof x.metrics[figure] === "number" ? [{ session: x.session, value: x.metrics[figure] as number }] : [])) : [];
        return (
          <Card key={engine} aria-labelledby={`rep-${engine}`} data-testid={`report-${engine}`}>
            <CardTitle id={`rep-${engine}`}>{engine === "all" ? "All engines" : label(engine)} · session {newest.session}</CardTitle>
            <p className="text-muted-foreground text-xs">Report {newest.run_id}, as of {newest.as_of}</p>
            {names.length === 0 ? (
              <p className="mt-2 text-sm">The report carries no figures.</p>
            ) : (
              <ScrollBox label={`${title} figures, ${engine}`}>
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Figure</th><th scope="col" className="p-2">Value</th></tr></thead>
                  <tbody>
                    {names.map((n) => (
                      <tr key={n} className="border-border border-t"><th scope="row" className="p-2 font-normal">{words(n)}</th><td className="p-2 tabular-nums">{newest.metrics[n] === null ? "not reported" : num(newest.metrics[n], 2)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </ScrollBox>
            )}
            {figure && points.length >= 2 ? (
              <div className="mt-3">
                <p className="text-sm font-medium">{words(figure)} by session</p>
                <SessionBars title={words(figure)} points={points} />
              </div>
            ) : null}
          </Card>
        );
      })}
    </>
  );
}
