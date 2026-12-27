import { RBars, RCurveChart } from "@/components/charts";
import { Scorecard } from "@/components/scorecard";
import { TradeBlotter } from "@/components/trade-blotter";
import { NotReported, PageTitle, ReadFailed } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { nyDayBefore } from "@/lib/ny";
import { stampNow } from "@/lib/stamp";
import type { RTrade } from "@/lib/r-curve";
import { rMult } from "@/lib/format";
import { drawableCurve, MIN_TRADES } from "@/lib/r-curve";
import { readTrades } from "@/lib/reads";
import { scorecards } from "@/lib/scorecard";
import { SOURCES } from "@/lib/sources";
import { tradesFromApi } from "@/lib/trades";

export const dynamic = "force-dynamic";
export const metadata = { title: "Scorecard" };

const DAYS_BACK = 90;
const PERIODS = [7, 30, DAYS_BACK] as const;

/**
 * One period's booked trades in R: the total, and how many won and lost. Only trades with an R count (one with none is
 * said in the counts above, never taken as zero); a period with none says so in words instead of a "0.00R".
 */
function Period({ days, trades, nowMs }: { days: number; trades: readonly RTrade[]; nowMs: number }) {
  const from = nyDayBefore(nowMs, days - 1);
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
      <PageTitle title="Scorecard" />
      <p className="text-muted-foreground text-sm">Is this trader any good, and is there enough to say so?</p>
      {!t.ok ? <ReadFailed what="Trades" r={t} source={SOURCES.trades} /> : null}
      {t.ok ? scorecards(t.data).map((s) => <Scorecard key={s.engine} score={s} daysBack={DAYS_BACK} />) : null}
      <h2 className="text-lg font-semibold">Every trade</h2>
      <p className="text-muted-foreground text-sm">
        The closed trades of the last {DAYS_BACK} days, in dollars and in R. The blotter names each trade&apos;s symbol; no chart does, and no curve is drawn under {MIN_TRADES} trades. R is a trade&apos;s result divided by the most its entry said it could lose: +1.00R made that much.
      </p>
      {t.ok ? (
        <p className="text-sm" data-testid="trade-counts">
          {t.data.trades.length} booked · {t.data.open} still open · {t.data.unpriced} closed but not priced (no intent on file, so no R) · buys withdrawn or run out with nothing bought: {t.data.unfilled ?? "not known"}{t.data.skipped > 0 ? ` · ${t.data.skipped} ${t.data.skipped === 1 ? "row" : "rows"} of the answer could not be read and ${t.data.skipped === 1 ? "is" : "are"} not listed` : ""}
        </p>
      ) : null}
      {t.ok && trades.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-3" data-testid="periods" role="group" aria-label="R by period, New York days">
          {PERIODS.map((p) => <Period key={p} days={p} trades={trades} nowMs={nowMs} />)}
        </div>
      ) : null}
      {t.ok && t.data.trades.length > 0 ? <TradeBlotter trades={t.data.trades} /> : null}
      {t.ok && trades.length === 0 ? <NotReported what="Trades" why={t.data.unpriced > 0 || t.data.skipped > 0 ? `No closed trade of the last ${DAYS_BACK} days can be listed: the counts above say why.` : `No trade has closed in the last ${DAYS_BACK} days.`} source={SOURCES.trades} /> : null}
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
