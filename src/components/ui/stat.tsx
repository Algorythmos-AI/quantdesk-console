import type { Tone } from "@/lib/safety";
import { cn } from "@/lib/utils";

const BAR: Record<Tone, string> = {
  good: "bg-good",
  warn: "bg-warn",
  bad: "bg-bad",
  info: "bg-info",
  neutral: "bg-muted-foreground",
};

/**
 * How much of a limit is used. `value` null means it could not be read: then no bar is drawn at all, because an empty
 * bar would read as "nothing used". `text` is always shown and always says the figure and its limit in words: the bar
 * only repeats it, so colour and length are never the only carriers.
 */
export interface StatMeter {
  value: number | null;
  max: number;
  min?: number;
  text: string;
  tone?: Tone;
  /** Draw the track as this many cells (a checklist, a run of sessions) instead of one bar: whole steps, counted. */
  segments?: number;
}

/** The share of the track a value fills, from 0 to 100; a value past either end fills to that end. */
export function meterPercent(value: number, min: number, max: number): number {
  if (!(max > min) || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

/**
 * A figure with its label, and when given its limit as a meter. The figure is text the caller has already formatted
 * (its unit, its sign, "not known"), so this never invents a number.
 */
export function Stat({ label, value, sub, meter, size = "md", className, testId }: { label: string; value: React.ReactNode; sub?: React.ReactNode; meter?: StatMeter; size?: "md" | "lg"; className?: string; testId?: string }) {
  const min = meter?.min ?? 0;
  const known = meter != null && meter.value != null && Number.isFinite(meter.value) && meter.max > min;
  // The meter's own value stays inside its range, like the bar; the real figure, past a limit or not, is in its text.
  const now = known ? Math.min(meter.max, Math.max(min, meter.value!)) : 0;
  return (
    <div data-slot="stat" data-testid={testId} className={cn("bg-inset border-border rounded-card min-w-0 border p-3", className)}>
      <p className="eyebrow">{label}</p>
      <p className={cn("mt-1 font-mono tracking-tight tabular-nums", size === "lg" ? "text-figure-lg" : "text-figure")}>{value}</p>
      {sub ? <p className="text-muted-foreground mt-0.5 text-xs">{sub}</p> : null}
      {meter ? (
        <div className="mt-2">
          {known ? (
            <div
              role="meter"
              aria-label={label}
              aria-valuemin={min}
              aria-valuemax={meter.max}
              aria-valuenow={now}
              aria-valuetext={meter.text}
              className={meter.segments ? "flex h-2 gap-0.5" : "bg-muted h-1.5 overflow-hidden rounded-full"}
            >
              {meter.segments ? (
                Array.from({ length: meter.segments }, (_, i) => (
                  <span key={i} data-cell={i < Math.round((meterPercent(meter.value!, min, meter.max) / 100) * meter.segments!) ? "on" : "off"} className={cn("h-full flex-1 rounded-[2px]", i < Math.round((meterPercent(meter.value!, min, meter.max) / 100) * meter.segments!) ? BAR[meter.tone ?? "neutral"] : "bg-muted")} />
                ))
              ) : (
                <div className={cn("h-full rounded-full", BAR[meter.tone ?? "neutral"])} style={{ width: `${meterPercent(meter.value!, min, meter.max)}%` }} />
              )}
            </div>
          ) : (
            <div data-meter="unknown" aria-hidden className="border-border h-1.5 rounded-full border border-dashed" />
          )}
          <p className="text-muted-foreground mt-1 text-xs tabular-nums">{meter.text}</p>
        </div>
      ) : null}
    </div>
  );
}
