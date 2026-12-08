import { failureWords } from "@/lib/desk-data";
import type { ReadinessDoc } from "@/lib/readiness";
import type { ReadinessRead } from "@/lib/reads";

/**
 * Where the readiness checklist on the page came from: the api, or the copy committed in the console, and why the
 * committed copy stands in. Said wherever a figure from the checklist is drawn, so the committed copy is never read
 * as the api's answer.
 */
export function ReadinessSource({ doc, source, apiReason, testId = "readiness-source", className = "text-sm" }: { doc: ReadinessDoc; source: ReadinessRead["source"]; apiReason: string | null; testId?: string; className?: string }) {
  return (
    <p className={className} data-testid={testId} data-source={source}>
      {source === "api" ? (
        <>From the api, as of {doc.asOf}.</>
      ) : (
        <>
          From the console&apos;s committed copy (<code>src/data/readiness.json</code>), as of {doc.asOf}; the owner updates it by pull request.{" "}
          {apiReason ? `The api's copy could not be read: ${failureWords({ ok: false, reason: apiReason })}` : "The api does not serve a checklist yet."}
        </>
      )}
    </p>
  );
}
