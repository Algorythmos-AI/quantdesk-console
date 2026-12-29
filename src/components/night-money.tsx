import { usd } from "@/lib/format";
import type { NightMoney } from "@/lib/night-money";
import { nyStamp } from "@/lib/ny";
import { realisedWord, type RealisedSpan } from "@/lib/realised";

const WHY: Record<Extract<NightMoney, { kind: "not_known" }>["why"], string> = {
  night: "Which session this is could not be read, so its dollars cannot be counted.",
  unread: "The trades could not be read.",
  incomplete: "A closed trade has no price on file, or part of the list could not be read, so the sum would not be whole.",
};

/** "Made US$1.20", "Lost US$0.50", "Flat US$0.00" or "No trade closed": the sign is a word, never colour or a dash alone. */
function figure(s: RealisedSpan): string {
  const word = realisedWord(s);
  return word === "No trade closed" ? word : `${word} ${usd(Math.abs(s.usd))}`;
}
const trades = (n: number) => (n === 1 ? "1 trade" : `${n} trades`);

/**
 * The dollars of the night's closed trades, inside the verdict card. In the page's own ink: a loss by the rules is no
 * fault, and the verdict above says whether there was one.
 */
export function HomeMoney({ money, daysBack }: { money: NightMoney; daysBack: number }) {
  return (
    <div data-testid="home-money" className="border-border mt-4 border-t pt-3">
      <p className="text-muted-foreground text-sm font-semibold">Made or lost on closed trades</p>
      <p data-testid="home-money-figure" className="text-3xl leading-tight font-bold break-words tabular-nums">
        {money.kind === "known" ? figure(money.session) : "Not known"}
      </p>
      {money.kind === "known" ? (
        <>
          {money.open > 0 ? (
            <p data-testid="home-money-open" className="mt-1 font-semibold">
              {money.open === 1 ? "1 trade is not fully sold on record and is not counted. It may still be held. If it was an option that expired unsold, that is a loss missing here." : `${money.open} trades are not fully sold on record and are not counted. They may still be held. If one was an option that expired unsold, that is a loss missing here.`}
            </p>
          ) : null}
          <p className="text-muted-foreground mt-1 text-sm">
            {money.session.trades > 0 ? `${trades(money.session.trades)} closed on ` : "On "}
            {nyStamp(money.day)}, before fees.
          </p>
          <p data-testid="home-money-week" className="mt-2">
            That week so far: <strong className="font-semibold tabular-nums">{money.week ? figure(money.week) : "Not known"}</strong>
            {money.week === null ? ". This page does not read back to its first day" : money.week.trades > 0 ? `, ${trades(money.week.trades)}` : ""}.
          </p>
          <p className="text-muted-foreground mt-1 text-xs">Counted from the order records received. A record that has not arrived is missing here. A trade bought more than {daysBack} days ago that is not fully sold on record is not seen here either. This is not the figure the loss limits use: that one also counts open positions and fees.</p>
        </>
      ) : (
        <p className="text-muted-foreground mt-1 text-sm">{WHY[money.why]}</p>
      )}
    </div>
  );
}
