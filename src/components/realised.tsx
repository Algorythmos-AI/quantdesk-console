import { Coins } from "lucide-react";
import { NotReported, ReadFailed } from "@/components/notices";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import type { ApiResult } from "@/lib/api";
import { usd } from "@/lib/format";
import { nyStamp } from "@/lib/ny";
import { atOrPast, realisedOf, realisedWord, type RealisedSpan } from "@/lib/realised";
import { SOURCES } from "@/lib/sources";
import type { TradesView } from "@/lib/types";

/** The owner's loss limits of the arming record in force, or why there is none to show. */
/** `late`: the control state they are read from is late, or of an age not known, so they may no longer hold (rule 7). */
export type LossLimits = { state: "armed"; account: string; dayUsd: number; weekUsd: number; late: boolean } | { state: "not-armed"; late: boolean } | { state: "unknown" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Lost US$0.50", "Made US$1.20", "Flat US$0.00" or "No trade closed": the sign is a word, never colour alone. */
function figure(s: RealisedSpan): string {
  const word = realisedWord(s);
  return word === "No trade closed" ? word : `${word} ${usd(Math.abs(s.usd))}`;
}

function Span({ testId, label, s, since, limit, limitName }: { testId: string; label: string; s: RealisedSpan; since: string; limit: number | null; limitName: string }) {
  return (
    <Stat
      testId={testId}
      label={label}
      value={figure(s)}
      sub={
        <>
          {s.trades === 0 ? `None closed ${since}.` : `${plural(s.trades, "trade", "trades")} closed ${since} · ${s.won} won, ${s.lost} lost.`}
          {limit !== null ? <> {limitName}: {usd(limit)}.</> : null}
          {limit !== null && atOrPast(s, limit) ? (
            <Badge tone="bad" className="mt-1 flex w-fit">Closed trades alone have lost the {limitName.toLowerCase()} or more</Badge>
          ) : null}
        </>
      }
    />
  );
}

/**
 * Dollars made or lost on closed trades today and this week, beside the owner's day and week loss limits. It draws no
 * bar and no "room left": execution stops entries on the broker's own equity change, which this sum is not (it leaves
 * out open positions and fees), so a small figure here is never an all clear (rule 7). `daysBack` is how far the read
 * went, said with the counts of what the figures leave out.
 */
export function RealisedCard({ trades, limits, nowMs, daysBack }: { trades: ApiResult<TradesView>; limits: LossLimits; nowMs: number; daysBack: number }) {
  const r = trades.ok ? realisedOf(trades.data.trades, nowMs) : null;
  const left = trades.ok ? [trades.data.open > 0 ? `${plural(trades.data.open, "trade is", "trades are")} still open` : null, trades.data.unpriced > 0 ? `${plural(trades.data.unpriced, "closed trade has", "closed trades have")} no price on file` : null, trades.data.skipped > 0 ? `${plural(trades.data.skipped, "row", "rows")} of the answer could not be read` : null].filter((x): x is string => x !== null) : [];
  return (
    <Card aria-labelledby="realised-h" data-testid="realised">
      <CardTitle id="realised-h" icon={Coins}>Made or lost on closed trades</CardTitle>
      {!trades.ok ? (
        <div className="mt-2"><ReadFailed what="Closed trades" r={trades} source={SOURCES.trades} /></div>
      ) : r ? (
        <div className="mt-2 text-sm">
          <div className="grid gap-2 sm:grid-cols-2">
            <Span testId="realised-today" label="Today" s={r.today} since={`on ${nyStamp(r.day)}, New York`} limit={limits.state === "armed" ? limits.dayUsd : null} limitName="Day limit" />
            <Span testId="realised-week" label="This week" s={r.week} since={`since ${nyStamp(r.week.from)}`} limit={limits.state === "armed" ? limits.weekUsd : null} limitName="Week limit" />
          </div>
          {left.length > 0 ? (
            <p className="mt-2 flex flex-wrap items-center gap-2" data-testid="realised-incomplete">
              <Badge tone="warn">Not every trade is counted</Badge>
              <span>In the last {daysBack} days {left.join(", ")}: none of these is in the figures above.</span>
            </p>
          ) : null}
          {limits.state === "not-armed" ? <p className="text-muted-foreground mt-2 text-xs" data-testid="realised-no-limit">Not armed: no arming record is in force, so no loss limit is shown beside these figures.</p> : null}
          {limits.state !== "unknown" && limits.late ? <p className="text-warn mt-2 text-xs" data-testid="realised-limits-late">The control state is late, or its age is not known: {limits.state === "armed" ? "these limits" : "\"not armed\""} may no longer hold.</p> : null}
          {limits.state === "unknown" ? <p className="mt-2 text-xs" data-testid="realised-no-limit"><Badge tone="neutral" unknown>Limits not known</Badge> The arming record could not be read, so no loss limit is shown beside these figures.</p> : null}
          <p className="text-muted-foreground mt-2 text-xs" data-testid="realised-note">
            These are not the figures execution stops entries on. Execution counts the broker&apos;s own change in account value for the day, which includes open positions and fees, so it can reach a limit before closed trades alone do; its latches are in the table below. The sum is made from the order events the api has received: if that feed is held, a closed trade is missing here and this card cannot tell. Only trades of the account the api serves are counted here{limits.state === "armed" ? `, and the limits are those of ${limits.account}` : ""}. A former account&apos;s trades are kept by the api and not served.
          </p>
        </div>
      ) : (
        <div className="mt-2"><NotReported what="Closed trades" why="Nothing to sum." source={SOURCES.trades} /></div>
      )}
    </Card>
  );
}
