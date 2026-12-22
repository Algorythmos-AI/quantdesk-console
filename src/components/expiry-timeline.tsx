import { expiryRules } from "@/lib/options-day";
import { Explain } from "@/components/ui/explain";

const FULL_DAY_CLOSE = "16:00";

/**
 * The expiry-day rules as a timeline: each time with its rule in a word or two, the whole sentence of each behind
 * Explain. The times are worked out from today's close (`close`, New York "HH:MM", from the session calendar); when it
 * is not known, each rule says how long before the close it is, never a full day's time. Execution applies them itself.
 */
export function ExpiryTimeline({ close, summary = "The rules in full" }: { close: string | null; summary?: string }) {
  const rules = expiryRules(close);
  return (
    <div data-testid="expiry-timeline" data-close={close ?? "unknown"}>
      {/* An early close, or one not known, is a state and stays in view; the usual one is said in the rules below. */}
      {close === FULL_DAY_CLOSE ? null : (
        <p className="mt-1 text-sm" data-testid="expiry-close">
          {close === null ? "Today's close is not known from the session calendar, so no clock time is given." : `Early close today: ${close} New York.`}
        </p>
      )}
      <ol aria-label="Expiry-day rules, New York time" className="mt-2 grid gap-2 sm:grid-cols-3">
        {rules.map((x) => (
          <li key={x.minutesBeforeClose} className="border-border bg-inset rounded-card relative border p-3">
            <p className="font-mono text-lg font-semibold tabular-nums">{x.at ?? `${x.minutesBeforeClose} min before the close`}</p>
            <p className="text-sm">{x.short}</p>
          </li>
        ))}
      </ol>
      <Explain className="mt-2" summary={summary}>
        <ul className="text-muted-foreground space-y-1 text-xs">
          {rules.map((x) => (
            <li key={x.minutesBeforeClose}><strong className="tabular-nums">{x.at === null ? "" : `${x.at} New York, `}{x.minutesBeforeClose} min before the close</strong>: {x.words}</li>
          ))}
          <li>Execution applies these itself, measured back from the session&apos;s close{close === null ? "" : `, ${close} New York today`}.</li>
        </ul>
      </Explain>
    </div>
  );
}
