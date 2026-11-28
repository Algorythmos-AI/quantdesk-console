import { RBars, RCurveChart } from "@/components/charts";
import { NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { rMult } from "@/lib/format";
import { drawableCurve, MIN_TRADES } from "@/lib/r-curve";
import { readReports } from "@/lib/reads";
import { tradesFromDrift } from "@/lib/trades";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trades" };

export default async function TradesPage() {
  const drift = await readReports("drift");
  const trades = drift.ok ? tradesFromDrift(drift.data.rows) : [];
  const curve = drift.ok ? drawableCurve(trades) : null;
  const booked = trades.filter((t) => t.booked !== false).length;
  return (
    <>
      <PageTitle title="Trades" />
      <p className="text-muted-foreground text-sm">Booked trades only, in R. No symbol is drawn, and nothing is drawn under {MIN_TRADES} trades.</p>
      {!drift.ok ? (
        <ReadFailed what="Trades" r={drift} />
      ) : trades.length === 0 ? (
        <NotReported what="Trades" why="The api serves no per-trade R yet: the page reads it from drift report rows that carry a live R, and none do." />
      ) : !curve ? (
        <NotReported what="R curve" why={`Only ${booked} booked ${booked === 1 ? "trade" : "trades"}: a curve needs at least ${MIN_TRADES}.`} />
      ) : (
        <>
          <Card aria-labelledby="curve-h">
            <CardTitle id="curve-h">R curve</CardTitle>
            <p className="text-muted-foreground text-sm" data-testid="curve-summary">
              {curve.points.length} booked trades · total {rMult(curve.total)} · deepest drawdown {rMult(curve.maxDd)} · {curve.wins} wins, {curve.losses} losses
            </p>
            <RCurveChart curve={curve} />
          </Card>
          <Card aria-labelledby="bars-h">
            <CardTitle id="bars-h">R per trade</CardTitle>
            <RBars curve={curve} />
          </Card>
        </>
      )}
    </>
  );
}
