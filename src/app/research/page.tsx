import { NotReported, PageTitle, ReadFailed, Skipped } from "@/components/panels";
import { newestByEngine, ReportCard } from "@/components/report-page";
import { readReports, type ReportKind } from "@/lib/reads";
import { SOURCES } from "@/lib/sources";

export const dynamic = "force-dynamic";
export const metadata = { title: "Research" };

const KINDS: { kind: ReportKind; title: string }[] = [
  { kind: "attribution", title: "P&L attribution" },
  { kind: "replay", title: "Replay parity" },
  { kind: "gates", title: "Evidence gates" },
];

export default async function ResearchPage() {
  const reads = await Promise.all(KINDS.map((k) => readReports(k.kind)));
  return (
    <>
      <PageTitle title="Research" />
      <p className="text-muted-foreground text-sm">
        What quantdesk-research has sent the api. Execution quality and drift have their own pages: <a className="text-primary underline" href="/tca">TCA</a>, <a className="text-primary underline" href="/drift">Drift</a>.
      </p>
      {KINDS.map(({ kind, title }, i) => {
        const r = reads[i]!;
        if (!r.ok) return <ReadFailed key={kind} what={title} r={r} source={SOURCES[kind]} />;
        const newest = newestByEngine(r.data.rows);
        return (
          <section key={kind} aria-label={title} className="space-y-4">
            <Skipped n={r.data.skipped} />
            {newest.length === 0 ? <NotReported what={title} why="None has been sent yet." source={SOURCES[kind]} last={null} brief /> : newest.map(([engine, rep]) => <ReportCard key={engine} engine={engine} report={rep} title={title} />)}
          </section>
        );
      })}
    </>
  );
}
