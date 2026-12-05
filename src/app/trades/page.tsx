import { RBars, RCurveChart } from "@/components/charts";
import { NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { rMult } from "@/lib/format";
import { drawableCurve, MIN_TRADES } from "@/lib/r-curve";
import { readTrades } from "@/lib/reads";
import { SOURCES } from "@/lib/sources";
import { tradesFromApi } from "@/lib/trades";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trades" };

const DAYS_BACK = 90;

export default async function TradesPage() {
  const t = await readTrades(DAYS_BACK);
  const trades = t.ok ? tradesFromApi(t.data.trades) : [];
  const curve = t.ok ? drawableCurve(trades) : null;
  const priced = trades.filter((x) => x.r !== null).length;
  return (
    <>
      <PageTitle title="Trades" />
      <p className="text-muted-foreground text-sm">
        Booked trades of the last {DAYS_BACK} days, in R. No symbol is drawn, and nothing is drawn under {MIN_TRADES} trades.
      </p>
      {!t.ok ? <ReadFailed what="Trades" r={t} source={SOURCES.trades} /> : null}
      {t.ok ? (
        <p className="text-sm" data-testid="trade-counts">
          {t.data.trades.length} booked · {t.data.open} still open · {t.data.unpriced} closed but not priced (no intent on file, so no R)
        </p>
      ) : null}
      {t.ok && trades.length === 0 ? <NotReported what="Trades" why={`No trade has closed in the last ${DAYS_BACK} days.`} source={SOURCES.trades} /> : null}
      {t.ok && trades.length > 0 && !curve ? <NotReported what="R curve" why={`Only ${priced} booked ${priced === 1 ? "trade has" : "trades have"} an R: a curve needs at least ${MIN_TRADES}.`} /> : null}
      {curve ? (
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
      ) : null}
    </>
  );
}
