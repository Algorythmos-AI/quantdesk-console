import { NyTime } from "@/components/ny-time";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { DASH, num, price, rMult, usdSigned } from "@/lib/format";
import { label } from "@/lib/safety";
import { BLOTTER_ROWS, blotterRows, kindWord, resultWord, sideWord } from "@/lib/trades";
import type { BookedTrade } from "@/lib/types";

const TONE = { Won: "good", Lost: "bad", Flat: "neutral" } as const;

/**
 * Every booked trade as a row, newest close first: when it closed, which engine, what it was, how many, in and out,
 * and what it made or lost in dollars and in R. The symbol is the underlying's, shown in this table as the positions
 * tables show it (owner decision, 22 Dec 2026); the charts on the page are handed none.
 * The result is a word with its icon beside the signed figure, never colour alone. A column the api did not send
 * readably is a dash.
 */
export function TradeBlotter({ trades }: { trades: readonly BookedTrade[] }) {
  const rows = blotterRows(trades);
  const totalCents = trades.reduce((a, t) => a + Math.round(t.realisedUsd * 100), 0);
  return (
    <Card aria-labelledby="blotter-h" data-testid="blotter">
      <CardTitle id="blotter-h">Blotter</CardTitle>
      <p className="text-muted-foreground text-sm" data-testid="blotter-summary">
        {rows.length < trades.length ? `The newest ${BLOTTER_ROWS} of ${trades.length} booked trades` : `${trades.length} booked ${trades.length === 1 ? "trade" : "trades"}`}, newest close first · all {trades.length} together {usdSigned(totalCents / 100)}. For an option the symbol is the underlying&apos;s. Prices are per share, or per contract as quoted; the dollars carry an option&apos;s hundred. Fees are not in them.
      </p>
      <div className="mt-2">
        <ScrollBox label="Booked trades">
          <table className="w-full min-w-[50rem] text-left text-sm">
            <thead className="bg-muted text-xs">
              <tr>
                <th scope="col" className="p-2">Closed</th>
                <th scope="col" className="p-2">Symbol</th>
                <th scope="col" className="p-2">Engine</th>
                <th scope="col" className="p-2">Kind</th>
                <th scope="col" className="p-2">Side</th>
                <th scope="col" className="p-2 text-right">Qty</th>
                <th scope="col" className="p-2 text-right">Entry</th>
                <th scope="col" className="p-2 text-right">Exit</th>
                <th scope="col" className="p-2">Result</th>
                <th scope="col" className="p-2 text-right">Made or lost</th>
                <th scope="col" className="p-2 text-right">R</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const result = resultWord(t);
                return (
                  <tr key={t.intentId} className="border-border border-t" data-testid="blotter-row">
                    <td className="p-2 whitespace-nowrap"><NyTime iso={t.closedAt} /></td>
                    <th scope="row" className="p-2 font-medium">{t.symbol ?? DASH}</th>
                    <td className="p-2">{label(t.engine)}</td>
                    <td className="p-2">{kindWord(t) ?? DASH}</td>
                    <td className="p-2">{sideWord(t) ?? DASH}</td>
                    <td className="p-2 text-right tabular-nums">{num(t.qty)}</td>
                    <td className="p-2 text-right tabular-nums">{price(t.entryAvg)}</td>
                    <td className="p-2 text-right tabular-nums">{price(t.exitAvg)}</td>
                    <td className="p-2"><Badge tone={TONE[result]}>{result}</Badge></td>
                    <td className="p-2 text-right font-mono tabular-nums">{usdSigned(t.realisedUsd)}</td>
                    <td className="p-2 text-right font-mono tabular-nums">{t.r === null ? <span title="No risk on the trade's intent, so no R">{DASH}</span> : rMult(t.r)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollBox>
      </div>
    </Card>
  );
}
