import { ArmedNowLine } from "@/components/client/armed-now";
import { ControlListsSync } from "@/components/client/control-bar-host";
import { StandingSwitchHost } from "@/components/client/standing-switch";
import { controlLists, headStart, Late, Pane, When } from "@/components/pane";
import { PageTitle } from "@/components/panels";
import { SwitchLimitsCard, SwitchStateCard } from "@/components/standing-parts";
import { armedNowOf } from "@/lib/armed-now";
import { loadDesk } from "@/lib/desk-data";
import { readControlState } from "@/lib/reads";
import { stampNow } from "@/lib/stamp";
import { readStanding } from "@/lib/standing-read";

export const dynamic = "force-dynamic";
export const metadata = { title: "Switch" };

/**
 * The switch: the one place where the owner gives or withdraws the standing yes for automatic arming. The page waits
 * for no read (components/pane.tsx). The two controls are outside every pane: a read that is slow, fails or throws
 * never takes the withdrawal away.
 */
export default async function SwitchPage() {
  const standing = readStanding();
  const control = readControlState();
  const lists = controlLists(loadDesk());
  await headStart(standing, control, lists);
  return (
    <>
      <PageTitle title="The switch" />
      <Pane name="The state of automatic arming">
        <When p={standing}>{(r) => (
          <SwitchStateCard
            read={r}
            now={new Date()}
            armedNow={
              <Late name="Whether the desk is armed now">
                <When p={control}>{(c) => <ArmedNowLine read={armedNowOf(c, new Date(), stampNow())} stamp={stampNow()} />}</When>
              </Late>
            }
          />
        )}</When>
      </Pane>
      <StandingSwitchHost />
      <Late name="The lists of the switch">
        <When p={lists}>{(l) => <ControlListsSync accounts={l.accounts} engines={l.engines} deliveries={l.deliveries} envs={l.envs} kills={l.kills} stamp={stampNow()} />}</When>
      </Late>
      <Pane name="The limits it covers">
        <When p={standing}>{(r) => <SwitchLimitsCard read={r} />}</When>
      </Pane>
    </>
  );
}
