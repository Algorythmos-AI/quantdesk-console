import { Happened, LookCloser, NeedsYou, NightLine, nightOf, Verdict, Zones } from "@/components/night";
import { NightStoryCard } from "@/components/night-story";
import { headStart, Pane, When } from "@/components/pane";
import { PageTitle } from "@/components/panels";
import { readMorning } from "@/lib/morning-input";
import { readNightStory } from "@/lib/night-story";

export const dynamic = "force-dynamic";
export const metadata = { title: "Last night" };

// Last night: the same verdict and the same list of what needs the owner as on Home, then what each trader did and why, then what each part of the night was. It only reads.

/** Waits for no read: the reads are started and, after a short head start, the frame is returned (components/pane.tsx). */
export default async function LastNightPage() {
  const reads = readMorning();
  // The story asks for the night's orders once the reads above say which night it is; the verdict does not wait for it.
  const story = readNightStory(reads);
  await headStart(reads, story);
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
                <Pane name="What it did">
                  <When p={story}>{(x) => <NightStoryCard story={x} />}</When>
                </Pane>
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
