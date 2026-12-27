import { ScrollText } from "lucide-react";
import { LocalTime } from "@/components/client/local-time";
import { NyTime } from "@/components/ny-time";
import { ReadFailed } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { usd } from "@/lib/format";
import { summaryOf, type Bought, type EngineStory, type NightStory, type NotDone, type Refused } from "@/lib/night-story";
import { nyDate, nyStamp, nyTime } from "@/lib/ny";
import { label } from "@/lib/safety";

// The night's story, for Last night: what each trader bought and why, what bought nothing, what was refused, and that
// what it passed on is not visible here. It only reads and has no control on it.

/** The heading names the day, so a time of that day is the clock alone; one of another day keeps its date. */
function At({ iso, day }: { iso: string; day: string }) {
  const t = Date.parse(iso);
  return (
    <>
      {Number.isFinite(t) && nyDate(t) === day ? <time dateTime={iso} title={iso}>{nyTime(iso).slice(0, 5)} New York</time> : <NyTime iso={iso} />}
      <LocalTime iso={iso} />
    </>
  );
}

/** "1 contract of SPY", "3 shares of AAA", or the count alone while the trade is not booked. */
function what(b: Bought): string {
  const n = b.qty === null ? "An amount not known" : String(b.qty);
  if (b.symbol === null) return n;
  const unit = b.assetClass === "option" ? "option contract" : b.assetClass === "stock" ? "share" : null;
  return unit === null ? `${n} of ${b.symbol}` : `${n} ${unit}${b.qty === 1 ? "" : "s"} of ${b.symbol}`;
}

function result(b: Bought): string {
  if (b.state === "open") return "Not closed yet by the records";
  if (b.usd === null) return "Result not known";
  const cents = Math.round(b.usd * 100);
  return `${cents > 0 ? "Made" : cents < 0 ? "Lost" : "Flat"} ${usd(Math.abs(cents) / 100)}`;
}

const AFTER_GAP = ", after being refused or missing for a time";
/** Of a trade not closed the order records say only that its stop was placed: it may have been withdrawn or run out since. */
function stopWords({ stop, state }: Bought, orders: EngineStory["orders"]): string {
  if (stop === "no_answer") return "Sent, and no answer on file";
  if (stop === "gap") return "Refused or missing when last on file";
  if (stop === "not_on_file") return orders === "whole" ? "No word of it on file" : "Not known";
  const after = stop === "placed_after_gap" ? AFTER_GAP : "";
  return state === "closed" ? `Placed at the broker${after}` : `Was placed at the broker${after}. Live says whether it still rests.`;
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function BoughtRow({ b, day, orders }: { b: Bought; day: string; orders: EngineStory["orders"] }) {
  const words = stopWords(b, orders);
  return (
    <li data-testid="story-bought" className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <strong className="font-semibold">Bought {what(b)}{b.price === null ? "" : ` at ${usd(b.price)}`}</strong>
        <span className="font-semibold tabular-nums">{result(b)}</span>
      </div>
      <dl className="mt-1 space-y-1 text-sm">
        <Fact name="When">{b.at === null ? (orders === "whole" ? "Not on file" : "Not known") : <At iso={b.at} day={day} />}</Fact>
        <Fact name="Why: its setup">{b.setup ?? (b.state === "open" ? "Not known until the trade is closed and booked" : "Not known")}</Fact>
        <Fact name="Stop order">{b.stop === "gap" || b.stop === "no_answer" ? <Badge tone="bad">{words}</Badge> : words}</Fact>
        {b.salesRefused > 0 ? <Fact name="Selling">{b.salesRefused === 1 ? "1 sale order was refused" : `${b.salesRefused} sale orders were refused`}</Fact> : null}
        {b.closedAt === null ? null : <Fact name="How it ended">{b.ending}, <At iso={b.closedAt} day={day} /></Fact>}
      </dl>
    </li>
  );
}

function RefusedRow({ r, day }: { r: Refused; day: string }) {
  return (
    <li data-testid="story-refused" className="py-3">
      <Badge tone={r.fault ? "bad" : "info"}>{r.fault ? "Fault in the desk" : "A limit did its job"}</Badge>
      <p className="mt-1">{r.words}</p>
      <p className="text-muted-foreground text-sm">
        {r.n === 1 ? "Once, at " : `${r.n} times, from `}<At iso={r.first} day={day} />{r.n === 1 ? "" : <> to <At iso={r.last} day={day} /></>}.{r.buys === r.n ? (r.n === 1 ? " It was a buy." : " All were buys.") : ""}
      </p>
    </li>
  );
}

function NotDoneRow({ r, day }: { r: NotDone; day: string }) {
  return (
    <li data-testid="story-not-done" className="py-3">
      <p>{r.words}</p>
      <p className="text-muted-foreground text-sm">{r.n === 1 ? "Once, at " : `${r.n} times, from `}<At iso={r.first} day={day} />{r.n === 1 ? "" : <> to <At iso={r.last} day={day} /></>}.</p>
    </li>
  );
}

function Trader({ s, day }: { s: EngineStory; day: string }) {
  const id = `story-${s.engine}`;
  return (
    <section aria-labelledby={`${id}-h`} data-testid={id} className="border-border border-t pt-3">
      <h3 id={`${id}-h`} className="font-semibold">{label(s.engine)}</h3>
      <p data-testid="story-summary">{summaryOf(s)}</p>
      <div className="mt-2 space-y-2 empty:hidden">
        {s.failed ? <ReadFailed what="Orders" r={s.failed} /> : null}
        {s.orders === "part" ? <p className="text-sm">This list may not be whole: some order messages could not be read, or there are more than this page reads.</p> : null}
        {s.trades === "unread" ? <p className="text-sm">The closed trades could not be read, so results are not known.</p> : null}
      </div>
      {s.bought.length > 0 ? <ul className="divide-border divide-y">{s.bought.map((b) => <BoughtRow key={b.id} b={b} day={day} orders={s.orders} />)}</ul> : null}
      {s.unfilled > 0 ? <p className="mt-2 text-sm">A buy order that ends with nothing bought was withdrawn or ran out. Nothing was spent on it.</p> : null}
      {s.refused.length > 0 ? (
        <>
          <h4 className="mt-3 text-sm font-semibold">Refused, and why</h4>
          <ul className="divide-border divide-y">{s.refused.map((r) => <RefusedRow key={r.key} r={r} day={day} />)}</ul>
          <p className="text-muted-foreground text-sm">Every request passes the order service&apos;s checks first. The record does not always say whether a refused request was to buy or to sell.</p>
        </>
      ) : null}
      {s.notDone.length > 0 ? (
        <>
          <h4 className="mt-3 text-sm font-semibold">Not refused, but nothing changed at that moment</h4>
          <ul className="divide-border divide-y">{s.notDone.map((r) => <NotDoneRow key={r.key} r={r} day={day} />)}</ul>
        </>
      ) : null}
      {s.earlier > 0 ? <p data-testid="story-earlier" className="mt-2 text-sm">{s.earlier === 1 ? "1 trade" : `${s.earlier} trades`} bought on an earlier night closed on this day. The dollars on Home go by the day a trade closed; this list goes by the night it was bought.</p> : null}
    </section>
  );
}

export function NightStoryCard({ story }: { story: NightStory }) {
  return (
    <Card aria-labelledby="story-h" data-testid="night-story" className="space-y-4">
      <CardTitle id="story-h" icon={ScrollText}>What it did, and why{story.day === null ? "" : `: ${nyStamp(story.day)}`}</CardTitle>
      {story.day === null ? <p>Which night this is could not be read, so what was done in it is not known.</p> : null}
      {story.day === null ? null : story.engines.map((s) => <Trader key={s.engine} s={s} day={story.day!} />)}
      <section aria-labelledby="story-passed-h" data-testid="story-passed" className="border-border border-t pt-3">
        <h3 id="story-passed-h" className="font-semibold">What it looked at and passed on</h3>
        <p><Badge tone="info" unknown>Not visible here yet</Badge></p>
        <p className="text-muted-foreground mt-1 text-sm">A trader&apos;s own checks, and why it passed on a trade, are not sent to this page. A refusal above is a different thing: the trader wanted that one.</p>
      </section>
      <p className="text-muted-foreground text-xs">Listed by the night a trade was bought, before fees, from the order records received. A setup is the pattern the trader bought on, by its own name for it.</p>
    </Card>
  );
}
