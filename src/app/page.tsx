import { ControlBar } from "@/components/client/control-bar";
import { PageTitle, ReadFailed, SafetyPanel, StatusBadge } from "@/components/panels";
import { Card, CardTitle } from "@/components/ui/card";
import { loadDesk } from "@/lib/desk-data";
import { accountsOf, deskSafety } from "@/lib/safety-input";

export const dynamic = "force-dynamic";
export const metadata = { title: "Today" };

export default async function TodayPage() {
  const d = await loadDesk();
  const view = deskSafety(d);
  return (
    <>
      <PageTitle title="Today" />
      {!d.control.ok ? <ReadFailed what="Control state" r={d.control} /> : null}
      <SafetyPanel view={view} />
      <Card aria-labelledby="health-h">
        <CardTitle id="health-h">Desk health</CardTitle>
        {d.health.ok ? (
          <p className="mt-2 text-sm">
            <StatusBadge s={d.health.data.status} /> <span className="text-muted-foreground">Worst of every app and the api&apos;s own checks. Detail on Operations.</span>
          </p>
        ) : (
          <div className="mt-2">
            <ReadFailed what="Health" r={d.health} />
          </div>
        )}
      </Card>
      {/* Always drawn: a kill must not depend on a read that has just failed. */}
      <ControlBar accounts={accountsOf(d)} engines={d.engines} />
    </>
  );
}
