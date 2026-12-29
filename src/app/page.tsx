import { FailedReads, MoreLinks, NeedsYou, NightLine, nightOf, TonightCard, Verdict, Zones } from "@/components/night";
import { HomeMoney } from "@/components/night-money";
import { headStart, Pane, When } from "@/components/pane";
import { PageTitle } from "@/components/panels";
import { readMorning, TRADES_DAYS_BACK } from "@/lib/morning-input";
import { nightMoney } from "@/lib/night-money";

export const dynamic = "force-dynamic";
export const metadata = { title: "Home" };

// Home: how the last night went, the dollars of its closed trades, what needs the owner, and what comes next. It only
// reads. The verdict and its words are worked out in lib/morning.ts; what happened in the night is on Last night.

/** Waits for no read: the reads are started and, after a short head start, the frame is returned (components/pane.tsx). */
export default async function HomePage() {
  const reads = readMorning();
  await headStart(reads);
  return (
    <>
      <PageTitle title="Home" />
      <Pane name="Home">
        <When p={reads}>
          {(r) => {
            const n = nightOf(r);
            return (
              <div className="space-y-4">
                <NightLine n={n} />
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
                  <div className="space-y-4">
                    <Verdict n={n}>
                      <HomeMoney money={nightMoney(r.trades, n.input.night, { atMs: r.atMs, daysBack: TRADES_DAYS_BACK })} daysBack={TRADES_DAYS_BACK} />
                    </Verdict>
                    <NeedsYou n={n} />
                    <div className="space-y-2 empty:hidden">
                      <FailedReads r={r} />
                    </div>
                  </div>
                  <TonightCard n={n} />
                </div>
              </div>
            );
          }}
        </When>
      </Pane>
      <MoreLinks />
      <Zones />
    </>
  );
}
