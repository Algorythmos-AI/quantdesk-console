import { CircleHelp } from "lucide-react";
import { nyStamp } from "@/lib/ny";

// An ISO instant with its offset, or a `YYYY-MM-DD` day. Date.parse alone is lenient (it reads "garbage 2026").
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** Whether a string is a time `nyStamp` can read. */
function readable(iso: string): boolean {
  return ISO.test(iso) && Number.isFinite(Date.parse(iso.length === 10 ? `${iso}T12:00:00Z` : iso));
}

/**
 * An instant drawn in New York time; the ISO string stays in `dateTime` and the tooltip. A string that is not a time is
 * never printed, not even in the tooltip: it reads "unknown time" with an icon (rule 7).
 */
export function NyTime({ iso }: { iso: string }) {
  if (!readable(iso))
    return (
      <span data-testid="time-unknown" className="inline-flex items-center gap-1">
        <CircleHelp aria-hidden className="size-3.5 shrink-0" />
        unknown time
      </span>
    );
  return (
    <time dateTime={iso} title={iso}>
      {nyStamp(iso)}
    </time>
  );
}
