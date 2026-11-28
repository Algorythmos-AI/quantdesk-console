import { NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { readReports } from "@/lib/reads";
import { label } from "@/lib/safety";

export const dynamic = "force-dynamic";
export const metadata = { title: "Research" };

export default async function ResearchPage() {
  const [tca, drift] = await Promise.all([readReports("tca"), readReports("drift")]);
  const rows = [
    { kind: "TCA", href: "/tca", r: tca },
    { kind: "Drift", href: "/drift", r: drift },
  ];
  return (
    <>
      <PageTitle title="Research" />
      <p className="text-muted-foreground text-sm">What quantdesk-research has sent the api, and the api lets the console read.</p>
      {rows.map(({ kind, href, r }) => (
        <Card key={kind} aria-labelledby={`r-${kind}`}>
          <CardTitle id={`r-${kind}`}>{kind} reports</CardTitle>
          {!r.ok ? (
            <div className="mt-2"><ReadFailed what={`${kind} reports`} r={r} /></div>
          ) : r.data.rows.length === 0 ? (
            <div className="mt-2"><NotReported what={`${kind} reports`} why="None sent yet." /></div>
          ) : (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {[...new Set(r.data.rows.map((x) => x.engine ?? "all"))].sort().map((e) => {
                const mine = r.data.rows.filter((x) => (x.engine ?? "all") === e);
                const newest = [...mine].sort((a, b) => (a.session < b.session ? 1 : -1))[0]!;
                return <li key={e}>{e === "all" ? "All engines" : label(e)}: {mine.length} reports, newest for session {newest.session}</li>;
              })}
            </ul>
          )}
          <p className="mt-2 text-sm"><a className="text-primary underline" href={href}>Open {kind}</a></p>
        </Card>
      ))}
      <NotReported what="Attribution, replay parity and evidence gates" why="quantdesk-api stores them but serves only TCA and drift reads, so the console cannot show them yet." />
    </>
  );
}
