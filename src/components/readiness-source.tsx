import { failureWords } from "@/lib/desk-data";
import type { ReadinessDoc } from "@/lib/readiness";
import type { ReadinessRead } from "@/lib/reads";
import { Badge } from "@/components/ui/badge";
import { nyDaysSince } from "@/lib/ny";

/** A checklist dated longer ago than this is said to be old: it may no longer say where the desk stands. */
export const READINESS_OLD_AFTER_DAYS = 3;

function CopyAge({ asOf, readAtMs }: { asOf: string; readAtMs: number }) {
  const days = nyDaysSince(asOf, readAtMs);
  if (days === null) return <span data-testid="readiness-age" data-old=""><Badge tone="warn" unknown>Date not readable</Badge></span>;
  const words = days <= 0 ? "Dated today" : `${days} ${days === 1 ? "day" : "days"} old`;
  const old = days > READINESS_OLD_AFTER_DAYS;
  return (
    <span data-testid="readiness-age" data-old={old ? "" : undefined}>
      <Badge tone={old ? "warn" : "neutral"}>{old ? `${words}: may no longer be current` : words}</Badge>
    </span>
  );
}

/**
 * Where the readiness checklist on the page came from: the api, or the copy committed in the console, and why the
 * committed copy stands in. Said wherever a figure from the checklist is drawn, so the committed copy is never read
 * as the api's answer.
 */
export function ReadinessSource({ doc, source, apiReason, readAtMs, testId = "readiness-source", className = "text-sm" }: { doc: ReadinessDoc; source: ReadinessRead["source"]; apiReason: string | null; readAtMs: number; testId?: string; className?: string }) {
  return (
    <p className={className} data-testid={testId} data-source={source}>
      {source === "api" ? (
        <>From the api, as of {doc.asOf}. <CopyAge asOf={doc.asOf} readAtMs={readAtMs} /></>
      ) : (
        <>
          From the console&apos;s committed copy (<code>src/data/readiness.json</code>), as of {doc.asOf}; the owner updates it by pull request. <CopyAge asOf={doc.asOf} readAtMs={readAtMs} />{" "}
          {apiReason ? `The api's copy could not be read: ${failureWords({ ok: false, reason: apiReason })}` : "The api does not serve a checklist yet."}
        </>
      )}
    </p>
  );
}
