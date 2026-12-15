import { EXPIRY_RULES } from "@/lib/options-day";
import { Explain } from "@/components/ui/explain";

/**
 * The expiry-day rules as a timeline: each time with its rule in a word or two, the whole sentence of each behind
 * Explain. Execution applies them itself; this only says when. Used by the browser's panels and the server's alike.
 */
export function ExpiryTimeline({ summary = "The rules in full" }: { summary?: string }) {
  return (
    <div data-testid="expiry-timeline">
      <ol aria-label="Expiry-day rules, New York time" className="mt-2 grid gap-2 sm:grid-cols-3">
        {EXPIRY_RULES.map((x) => (
          <li key={x.at} className="border-border bg-inset rounded-card relative border p-3">
            <p className="font-mono text-lg font-semibold tabular-nums">{x.at}</p>
            <p className="text-sm">{x.short}</p>
          </li>
        ))}
      </ol>
      <Explain className="mt-2" summary={summary}>
        <ul className="text-muted-foreground space-y-1 text-xs">
          {EXPIRY_RULES.map((x) => (
            <li key={x.at}><strong className="tabular-nums">{x.at} New York</strong>: {x.words}</li>
          ))}
          <li>Execution applies these itself. On a 13:00 half day each time is three hours earlier.</li>
        </ul>
      </Explain>
    </div>
  );
}
