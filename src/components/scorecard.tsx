import { UsdCurveChart } from "@/components/charts";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { usd } from "@/lib/format";
import { nyStamp } from "@/lib/ny";
import { MIN_TRADES } from "@/lib/r-curve";
import { label, type Tone } from "@/lib/safety";
import { TRADES_TO_JUDGE, type EntryCost, type Group, type Score, type ScoreVerdict } from "@/lib/scorecard";

const plural = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
/** "Made US$1.20", "Lost US$0.50" or "Flat US$0.00": the sign is a word, never colour or a dash alone. */
const madeLost = (v: number): string => `${Math.round(v * 100) > 0 ? "Made" : Math.round(v * 100) < 0 ? "Lost" : "Flat"} ${usd(Math.abs(v))}`;

// No verdict here is green: this many trades may start a judgement, and never proves one.
const CHIP: Record<ScoreVerdict, [string, Tone]> = {
  incomplete: ["Not known", "warn"],
  early: ["Too early to judge", "neutral"],
  losing: ["Losing money so far", "warn"],
  even: ["Breaking even so far", "neutral"],
  one_trade: ["Carried by one trade", "warn"],
  making: ["Making money so far, not proven", "info"],
};

function because(s: Score): string {
  switch (s.verdict) {
    case "incomplete":
      return `${s.full ? "There may be more trades than this page can read" : "A trade is still open by the records, has no price, or could not be read"}, so this trader is not judged: a loss may be missing. The ${plural(s.n, "trade")} listed: ${madeLost(s.usd)}. The figures below count only those.`;
    case "early":
      return `${plural(s.n, "trade")} cannot tell luck from skill. One more trade can still swing every figure below.`;
    case "losing":
      return `It lost money over ${s.n} trades.`;
    case "even":
      return `Its wins and losses over ${s.n} trades cancel out.`;
    case "one_trade":
      return `Without its best trade it would be: ${madeLost(s.withoutBest)}.`;
    case "making":
      return `Without its best trade it would still be: ${madeLost(s.withoutBest)}.`;
  }
}

/**
 * The price a trader writes down when it decides is not the same thing for each: the asking price (or its own limit) for
 * one, the middle price (or its trigger) for the other. The record does not say which, so the page says what is usual.
 */
const PRICE_SEEN: Record<string, { name: string; note: string }> = {
  options_clone: { name: "the asking price", note: "The asking price is what sellers want, above the middle of the market, and that gap is a cost not counted here. Where it had no asking price, its own limit stands in." },
  gap_hunter: { name: "the middle price", note: "The middle price lies halfway between what buyers offer and sellers want. Where it had none, its trigger price stands in." },
};
const ANY_PRICE = { name: "the price it wrote down", note: "Which price this trader writes down is not known here." };

/** Two decimals, but one just off 1 never reads as 1: the line between losing and making money runs there. */
function factorWords(v: number): string {
  const drawn = v.toFixed(2);
  return drawn !== "1.00" || v === 1 ? drawn : v > 1 ? "Just over 1" : "Just under 1";
}

function costWords(c: EntryCost): string {
  const cents = Math.round(c.usd * 100);
  return cents === 0 ? "The same" : `${usd(Math.abs(c.usd))} ${cents > 0 ? "over" : "under"} it`;
}

/** Each group with its count, what it made or lost, and the average trade; under the least number to judge on, it says so. */
function Groups({ groups, average }: { groups: readonly Group[]; average?: boolean }) {
  return (
    <ul className="mt-1">
      {groups.map((g) => (
        <li key={g.name} className="border-border flex flex-wrap items-baseline justify-between gap-x-4 border-t py-2 first:border-t-0">
          <span className="min-w-0 break-words">{g.name} <span className="text-muted-foreground text-sm">({plural(g.n, "trade")})</span></span>
          <span className="tabular-nums">{madeLost(g.usd)}</span>
          {average ? <span className="text-muted-foreground w-full text-sm">Average trade: {madeLost(g.usd / g.n)}.{g.n < TRADES_TO_JUDGE ? " Too few to judge." : ""}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Is this trader any good, and is there enough to say so? Its closed trades in dollars, each figure with its count. */
export function Scorecard({ score: s, daysBack }: { score: Score; daysBack: number }) {
  const [word, tone] = CHIP[s.verdict];
  const id = `score-${s.engine}`;
  const seen = PRICE_SEEN[s.engine] ?? ANY_PRICE;
  return (
    <Card aria-labelledby={id} data-testid={id} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <h2 id={id} className="text-lg font-semibold">{label(s.engine)}</h2>
        <p className="text-muted-foreground text-sm">
          {plural(s.n, "closed trade")}, {s.first === s.last ? nyStamp(s.first) : `${nyStamp(s.first)} to ${nyStamp(s.last)}`}. This page reads the last {daysBack} days. Dollars are before fees.
        </p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <div>
          <p data-testid="score-verdict"><Badge tone={tone} unknown={s.verdict === "incomplete"} size="md">{word}</Badge></p>
          <p data-testid="score-total" className="mt-2 text-3xl leading-tight font-bold break-words tabular-nums">{s.verdict === "incomplete" ? "Not known" : madeLost(s.usd)}</p>
          <p data-testid="score-because" className="mt-1">{because(s)}</p>
        </div>
        <Stat
          testId="score-evidence"
          label="Evidence so far"
          value={plural(s.n, "trade")}
          sub={`Closed on ${plural(s.days, "different day")}.`}
          meter={{ value: s.n, max: TRADES_TO_JUDGE, text: `${s.n < TRADES_TO_JUDGE ? `${s.n} of the ${TRADES_TO_JUDGE} trades needed to start judging.` : `${s.n} trades. Judging can start at ${TRADES_TO_JUDGE}.`} Trusting it with more money needs far more.`, tone: "info" }}
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="score-figures">
        <Stat label="Wins" value={`${s.won} of ${s.n}`} sub={`${plural(s.lost, "loss", "losses")}${s.flat > 0 ? `, ${s.flat} flat` : ""}.${s.won > 0 && s.lost > 0 ? " Under half can still be fine if wins are bigger than losses." : ""}`} />
        <Stat label="Average trade" value={madeLost(s.avg)} sub={`Over ${plural(s.n, "trade")}.`} />
        <Stat label="Average win" value={s.avgWin === null ? "No win yet" : usd(s.avgWin)} sub={s.avgWin === null ? undefined : `Over ${plural(s.won, "win")}.`} />
        <Stat label="Average loss" value={s.avgLoss === null ? "No loss yet" : usd(-s.avgLoss)} sub={s.avgLoss === null ? undefined : `Over ${plural(s.lost, "loss", "losses")}.${s.avgWin === null ? "" : " Best kept smaller than the average win."}`} />
        <Stat label="Profit factor" value={s.profitFactor === null ? "No loss yet" : factorWords(s.profitFactor)} sub={`Dollars won for each dollar lost, over ${plural(s.n, "trade")}. Above 1 makes money.`} />
        <Stat label="Worst fall" value={usd(s.worstFall)} sub={`The deepest drop from a high point, adding ${plural(s.n, "trade")} one by one.`} />
      </div>
      {s.running.points.length >= MIN_TRADES ? (
        <div>
          <h3 className="font-semibold">Running result, in dollars</h3>
          <p className="text-muted-foreground text-sm">Each closed trade added to the ones before it. Shaded: how far below its high point.</p>
          <UsdCurveChart curve={s.running} />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">A line of the running result needs at least {MIN_TRADES} trades.</p>
      )}
      <div data-testid="score-setups">
        <h3 className="font-semibold">Results by setup</h3>
        <p className="text-muted-foreground text-sm">A setup is the pattern the trader bought on, by its own name for it.</p>
        <Groups groups={s.setups} average />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <div data-testid="score-endings">
          <h3 className="font-semibold">How trades ended</h3>
          <Groups groups={s.endings} />
          <p className="text-muted-foreground text-sm">The stop order waits at the broker and sells by itself when the price falls too far. The bot can also sell at a loss by its own rules.</p>
        </div>
        <div data-testid="score-costs">
          <h3 className="font-semibold">What trading costs it</h3>
          <Stat
            className="mt-2"
            label={`Paid when buying, against ${seen.name}`}
            value={s.entryCost === null ? "Not known" : costWords(s.entryCost)}
            sub={s.entryCost === null ? "No trade here says which price the trader wrote down when it decided." : `Average for each trade, known for ${s.entryCost.n} of ${plural(s.n, "trade")}.${Math.round(s.entryCost.usd * 100) < 0 ? " That is not a saving." : ""} ${seen.note} Already in the results above.`}
          />
          <p className="mt-2 text-sm">When selling: not known. The price seen at a sale is not kept reliably.</p>
          {(s.verdict === "making" || s.verdict === "one_trade") && Math.round(s.avg * 100) > 0 ? <p className="mt-1 text-sm">It makes {usd(s.avg)} a trade before fees. Fees and worse prices of that much a trade would wipe it out.</p> : null}
        </div>
      </div>
    </Card>
  );
}
