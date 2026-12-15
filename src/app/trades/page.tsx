import { RBars, RCurveChart } from "@/components/charts";
import { NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { nyDate } from "@/lib/ny";
import { stampNow } from "@/lib/stamp";
import type { RTrade } from "@/lib/r-curve";
import { rMult } from "@/lib/format";
import { drawableCurve, MIN_TRADES } from "@/lib/r-curve";
import { readTrades } from "@/lib/reads";
import { SOURCES } from "@/lib/sources";
import { tradesFromApi } from "@/lib/trades";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trades" };

const DAYS_BACK = 90;
const PERIODS = [7, 30, DAYS_BACK] as const;

/**
 * One period's booked trades in R: the total, and how many won and lost. Only trades with an R count (one with none is
 * said in the counts above, never taken as zero); a period with none says so in words instead of a "0.00R".
 */
function Period({ days, trades, nowMs }: { days: number; trades: readonly RTrade[]; nowMs: number }) {
  const from = nyDate(nowMs - (days - 1) * 86_400_000);
  const inside = trades.filter((t) => t.r !== null && t.day !== null && t.day >= from);
  const total = Math.round(inside.reduce((a, t) => a + (t.r ?? 0), 0) * 1e4) / 1e4;
  const wins = inside.filter((t) => (t.r ?? 0) > 0).length;
  const losses = inside.filter((t) => (t.r ?? 0) < 0).length;
  return (
    <Stat
      testId={`period-${days}`}
      label={`Last ${days} days`}
      value={inside.length === 0 ? "No trade" : rMult(total)}
      sub={inside.length === 0 ? `None closed with an R since ${from}.` : `${inside.length} trade${inside.length === 1 ? "" : "s"} since ${from} · ${wins} won, ${losses} lost`}
    />
  );
}

export default async function TradesPage() {
  const nowMs = stampNow();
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
      {t.ok && trades.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-3" data-testid="periods" role="group" aria-label="R by period, New York days">
          {PERIODS.map((p) => <Period key={p} days={p} trades={trades} nowMs={nowMs} />)}
        </div>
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
