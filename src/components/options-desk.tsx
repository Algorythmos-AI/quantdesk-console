import { NotReported, ReadFailed } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { num, price } from "@/lib/format";
import { nyDate } from "@/lib/ny";
import { stampNow } from "@/lib/stamp";
import { readEdition, readFocus } from "@/lib/reads";
import { isNoneYet, SOURCES } from "@/lib/sources";
import { NyTime } from "@/components/ny-time";

/**
 * The options clone's names for the session and, beside each, the numbers of the after-close edition they come from.
 * Private (behind Access): symbols are shown here and nowhere in a chart. Only numbers and level names are drawn; no
 * text the routine wrote is kept (`parseEdition`).
 */
export async function OptionsDesk() {
  const focus = await readFocus();
  const today = nyDate(stampNow());
  const edition = focus.ok ? await readEdition(focus.data.session) : null;
  return (
    <Card aria-labelledby="focus-h" data-testid="focus">
      <CardTitle id="focus-h">Focus names and the edition behind them</CardTitle>
      {!focus.ok ? (
        isNoneYet(focus) ? (
          <div className="mt-2"><NotReported what="Focus names" why="No options edition has been sent to the api yet." source={SOURCES.focus} last={null} /></div>
        ) : (
          <div className="mt-2"><ReadFailed what="Focus" r={focus} source={SOURCES.focus} /></div>
        )
      ) : (
        <>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            Session {focus.data.session}
            <Badge tone={focus.data.session === today ? "good" : "warn"}>{focus.data.session === today ? "Today's session" : "From another session"}</Badge>
            <span className="text-muted-foreground text-xs">edition as of <NyTime iso={focus.data.asOf} /></span>
          </p>
          {focus.data.items.length === 0 ? (
            <p className="text-muted-foreground mt-2 text-sm">The edition names no focus.</p>
          ) : (
            <ScrollBox label="Focus names">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-muted text-xs">
                  <tr><th scope="col" className="p-2">Rank</th><th scope="col" className="p-2">Name</th><th scope="col" className="p-2">Bias</th><th scope="col" className="p-2">Last close</th><th scope="col" className="p-2">ATR 14</th><th scope="col" className="p-2">Expected move, day</th><th scope="col" className="p-2">Close</th><th scope="col" className="p-2">Levels</th></tr>
                </thead>
                <tbody>
                  {focus.data.items.map((i) => {
                    const t = edition && edition.ok ? edition.data.tickers.find((x) => x.symbol === i.symbol) : undefined;
                    return (
                      <tr key={i.symbol} className="border-border border-t" data-testid="focus-row">
                        <td className="p-2 tabular-nums">{i.rank}</td>
                        <th scope="row" className="p-2 font-medium">{i.symbol}</th>
                        <td className="p-2">{i.bias}</td>
                        <td className="p-2 tabular-nums">{price(t?.close)}</td>
                        <td className="p-2 tabular-nums">{price(t?.atr14)}</td>
                        <td className="p-2 tabular-nums">{t?.expectedMoveDay == null ? "—" : num(t.expectedMoveDay, 2)}</td>
                        <td className="p-2">{t?.closeChip ?? "—"}</td>
                        <td className="p-2 text-xs">{t && t.levels.length ? t.levels.slice(0, 4).map((l) => `${l.name} ${price(l.price)}`).join(" · ") : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollBox>
          )}
          {edition && !edition.ok ? (
            <div className="mt-2">{isNoneYet(edition) ? <NotReported what="Edition numbers" why="The api has no edition for this session." source={SOURCES.focus} /> : <ReadFailed what="Edition numbers" r={edition} />}</div>
          ) : null}
        </>
      )}
    </Card>
  );
}
