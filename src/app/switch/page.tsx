import { ControlListsSync } from "@/components/client/control-bar-host";
import { StandingSwitchHost } from "@/components/client/standing-switch";
import { controlLists, headStart, Late, Pane, When } from "@/components/pane";
import { PageTitle } from "@/components/panels";
import { SwitchLimitsCard, SwitchStateCard } from "@/components/standing-parts";
import { loadDesk } from "@/lib/desk-data";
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
  const lists = controlLists(loadDesk());
  await headStart(standing, lists);
  return (
    <>
      <PageTitle title="The switch" />
      <Pane name="The state of automatic arming">
        <When p={standing}>{(r) => <SwitchStateCard read={r} now={new Date()} />}</When>
      </Pane>
      <StandingSwitchHost />
      <Late name="The lists of the switch">
        <When p={lists}>{(l) => <ControlListsSync accounts={l.accounts} engines={l.engines} deliveries={l.deliveries} envs={l.envs} stamp={stampNow()} />}</When>
      </Late>
      <Pane name="The limits it covers">
        <When p={standing}>{(r) => <SwitchLimitsCard read={r} />}</When>
      </Pane>
    </>
  );
}
