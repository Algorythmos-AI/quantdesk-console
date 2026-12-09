import { PageTitle } from "@/components/panels";
import { ScrollBox } from "@/components/scroll-box";
import { Card, CardTitle } from "@/components/ui/card";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const dynamic = "force-dynamic";
export const metadata = { title: "Engineering" };

const FEEDS = [
  ["/control/state", "control", "Arming, kill files, audit head", "every page"],
  ["/snapshot/{engine}", "snapshot", "Budgets, latches, positions, working orders, SLOs", "Today, Live, engine pages"],
  ["/orders", "orders", "Order events (without the broker's raw answer)", "engine pages"],
  ["/health", "health", "Every app's heartbeat and the api's own checks", "Today, Operations, Host, Live"],
  ["/audit", "audit", "The control audit chain", "Operations"],
  ["/tca, /drift", "tca, drift", "Execution quality and drift reports", "TCA, Drift"],
  ["/attribution, /replay, /gates", "attribution, replay, gates", "P&L attribution, replay parity, evidence gates", "Research"],
  ["/trades?since=", "trades", "Booked trades with R, from order events", "Trades"],
  ["/api/focus, /api/edition/{day}", "focus, edition", "The clone's names and the numbers of the edition behind them", "Options"],
  ["/sse", "sse", "Order and snapshot events, resumable", "every page (live rows and refresh trigger)"],
] as const;

function vendored(): { core: string; bundle: string } {
  try {
    const root = process.cwd();
    const core = readFileSync(join(root, "CORE_SHA"), "utf8").trim();
    const lock = JSON.parse(readFileSync(join(root, "contracts", "contracts.lock.json"), "utf8")) as { bundle_sha256?: string };
    return { core, bundle: lock.bundle_sha256 ?? "unknown" };
  } catch {
    return { core: "unknown", bundle: "unknown" };
  }
}

export default function EngineeringPage() {
  const v = vendored();
  return (
    <>
      <PageTitle title="Engineering" />
      <Card aria-labelledby="how-h">
        <CardTitle id="how-h">How the console gets its data</CardTitle>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          <li>The console reads only quantdesk-api, through one client. It holds no broker key and no database.</li>
          <li>Each page is rendered on the server per request. A read is a GET signed with the console&apos;s machine key (<code>GET /path?query</code>, HMAC-SHA256, core&apos;s headers); the key comes from a file under <code>/run/secrets</code>.</li>
          <li>The browser never sees the key. Live updates are the api&apos;s event stream relayed at <code>/api/stream</code>, cut down to each event&apos;s type, cursor and time, and for an order event the fields its row is drawn from; an order event is put in its place at once, a change of positions is read again through the console, the page itself is drawn again after an order event, and after a snapshot event where it shows no live rows or where that read shows a change outside the positions, and the header says whether the stream is up or silent.</li>
          <li>Owner controls go through <code>/api/control/*</code>, which forwards the Access token the browser already has. The api checks the owner, the step-up code and writes the audit entry.</li>
          <li>Every response is checked against the vendored contracts and the data-class denylist. A row that does not fit is skipped and counted; a read that fails is drawn as unknown, never as OK.</li>
          <li>Freshness is the api&apos;s own age and stale flag against the feed&apos;s rhythm. Nothing is judged by a guessed market calendar.</li>
        </ul>
      </Card>
      <Card aria-labelledby="feeds-h">
        <CardTitle id="feeds-h">Feeds</CardTitle>
        <ScrollBox label="Feeds the console reads">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="bg-muted text-xs"><tr><th scope="col" className="p-2">Read</th><th scope="col" className="p-2">Key scope</th><th scope="col" className="p-2">What</th><th scope="col" className="p-2">Used by</th></tr></thead>
            <tbody>
              {FEEDS.map(([path, scope, what, by]) => (
                <tr key={path} className="border-border border-t"><td className="p-2 font-mono text-xs">{path}</td><td className="p-2">{scope}</td><td className="p-2">{what}</td><td className="p-2">{by}</td></tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
      </Card>
      <Card aria-labelledby="build-h">
        <CardTitle id="build-h">This build</CardTitle>
        <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[12rem_1fr]">
          <dt className="text-muted-foreground">Build commit</dt><dd className="font-mono text-xs">{process.env.BUILD_SHA || "not set"}</dd>
          <dt className="text-muted-foreground">quantdesk-core pin</dt><dd className="font-mono text-xs">{v.core}</dd>
          <dt className="text-muted-foreground">Contract bundle</dt><dd className="font-mono text-xs break-all">{v.bundle}</dd>
        </dl>
      </Card>
    </>
  );
}
