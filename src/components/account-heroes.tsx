import { Sourced } from "@/components/client/ages";
import { AccountsSkipped, FreshBadge } from "@/components/panels";
import { Badge } from "@/components/ui/badge";
import { freshnessOf } from "@/lib/freshness";
import { hero } from "@/lib/now-state";
import type { KillFile, SnapshotRow } from "@/lib/types";
import { accountLine, type AccountRows } from "@/lib/snapshot-rows";
import { stampNow } from "@/lib/stamp";

/**
 * What an engine is doing now, one line per account row of its snapshot, each named by its account when there is more
 * than one; no row: the one line that says so. Rows that could not be read are said as "Not known" with their count.
 * `fresh`: each line carries its own row's freshness badge.
 */
export function AccountHeroes({ engine, acc, kill, market, fresh = false }: { engine: string; acc: AccountRows; kill: KillFile | null; market: "open" | "closed" | null; fresh?: boolean }) {
  // No row at all: the one line that says so. Every row skipped is not "no snapshot": the skipped line below says it.
  const each: (SnapshotRow | null)[] = acc.rows.length > 0 ? acc.rows : acc.skipped > 0 ? [] : [null];
  return (
    <>
      {each.map((snap, i) => {
        const h = hero({ snapshot: snap, kill, market });
        const f = freshnessOf({ ageS: snap ? snap.age_s : null, stale: snap?.stale });
        return (
          <p key={snap?.account_ref ?? i} data-account={snap?.account_ref} className="mt-2 flex flex-wrap items-center gap-2">
            {acc.rows.length > 1 && snap ? <span className="font-semibold">{accountLine(engine, snap, acc.rows)}</span> : null}
            <Sourced f={f} stamp={stampNow()}>
              <Badge tone={h.tone} unknown={!snap}>{h.word}</Badge>
            </Sourced>
            {fresh ? <FreshBadge f={f} /> : null}
            <Sourced f={f} stamp={stampNow()}>
              <span className="text-sm">{h.line}</span>
            </Sourced>
          </p>
        );
      })}
      {acc.skipped > 0 ? <div className="mt-2"><AccountsSkipped engine={engine} n={acc.skipped} /></div> : null}
    </>
  );
}
