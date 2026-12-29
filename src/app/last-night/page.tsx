import { Happened, LookCloser, NeedsYou, NightLine, nightOf, Verdict, Zones } from "@/components/night";
import { headStart, Pane, When } from "@/components/pane";
import { PageTitle } from "@/components/panels";
import { readMorning } from "@/lib/morning-input";

export const dynamic = "force-dynamic";
export const metadata = { title: "Last night" };

// Last night: the same verdict and the same list of what needs the owner as on Home, and under them what each part of the night was. It only reads.

/** Waits for no read: the reads are started and, after a short head start, the frame is returned (components/pane.tsx). */
export default async function LastNightPage() {
  const reads = readMorning();
  await headStart(reads);
  return (
    <>
      <PageTitle title="Last night" />
      <Pane name="Last night">
        <When p={reads}>
          {(r) => {
            const n = nightOf(r);
            return (
              <div className="space-y-4">
                <NightLine n={n} />
                <Verdict n={n} />
                <NeedsYou n={n} />
                <Happened n={n} />
              </div>
            );
          }}
        </When>
      </Pane>
      <LookCloser />
      <Zones />
    </>
  );
}
