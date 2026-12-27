import { usd, usdSigned } from "@/lib/format";
import type { RCurve } from "@/lib/r-curve";
import { cn } from "@/lib/utils";

// Charts are hand-written: no chart library, and no symbol anywhere in them. Each carries a text summary for a screen
// reader. The marks are SVG on a 100 by 100 plot that stretches to the width (its strokes keep their width); every
// word and number around them (the value axis, the ends of the time axis, value labels) is ordinary text at its own
// size, placed by percentage. So a label reads the same on a phone as on a desk, with no script and nothing measured.

/** A straight map from [min, max] onto [a, b]; a span of zero maps everything to `a`. */
export function scale(min: number, max: number, a: number, b: number): (v: number) => number {
  const span = max - min || 1;
  return (v: number) => a + ((v - min) / span) * (b - a);
}

/**
 * Round tick values covering [lo, hi], about `count` of them, on steps of 1, 2 or 5 times a power of ten. Zero is a
 * tick whenever it lies in the range, so the line a value rises or falls from is always marked.
 */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (lo > hi) [lo, hi] = [hi, lo];
  if (lo === hi) {
    const pad = Math.abs(lo) || 1;
    lo -= pad;
    hi += pad;
  }
  const raw = (hi - lo) / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow;
  const out: number[] = [];
  const end = Math.ceil(hi / step - 1e-9) * step;
  for (let k = Math.floor(lo / step + 1e-9); k * step <= end + step * 1e-9; k++) {
    const v = Number((k * step).toPrecision(12));
    out.push(v === 0 ? 0 : v);
  }
  return out;
}

/** A tick's words: as few decimals as its step needs, a true minus sign, and the unit when there is one. */
export function tickText(v: number, step: number, unit = ""): string {
  const dp = step >= 1 || step <= 0 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
  const s = Math.abs(v).toFixed(dp);
  return `${v < 0 && Number(s) !== 0 ? "−" : ""}${s}${unit}`;
}

/** A bar's own value as words: no decimals a whole number does not have, and at most one place finer than the axis. */
export function valueText(v: number, step: number, unit = ""): string {
  const t = tickText(v, Number.isInteger(v) ? 1 : step / 10, "");
  return `${t.includes(".") ? t.replace(/\.?0+$/, "") : t}${unit}`;
}

const stepOf = (ticks: number[]): number => (ticks.length > 1 ? ticks[1]! - ticks[0]! : 1);

/**
 * Value labels sit on bars only when each bar's slot is wider than a label such as "+1.23R" (about 45 px at 12 px).
 * The plot is about 270 px wide on a phone, 520 px from a tablet width (sm) and 900 px from a desk width (lg), so:
 * up to 6 bars always, up to 11 from sm, up to 20 from lg, and never past 20.
 */
export const valueLabelClass = (bars: number): string | null =>
  bars <= 6 ? "" : bars <= 11 ? "hidden sm:block" : bars <= 20 ? "hidden lg:block" : null;

interface Frame {
  testId?: string;
  summary: string;
  ticks: number[];
  /** Where a value sits, as a percentage of the plot's height from the top. */
  y: (v: number) => number;
  unit?: string;
  first: string;
  last: string;
  children: React.ReactNode;
  overlay?: React.ReactNode;
}

/** The frame every chart shares: value axis and gridlines, the plot, and the two ends of the time axis. */
function ChartFrame({ testId, summary, ticks, y, unit, first, last, children, overlay }: Frame) {
  const step = stepOf(ticks);
  return (
    <div role="img" aria-label={summary} data-testid={testId} className="mt-2 text-xs">
      {/* The room above and below the plot holds the end ticks and the value labels that stand past it. */}
      <div className="flex py-4">
        <div aria-hidden className="text-muted-foreground relative w-12 shrink-0 tabular-nums">
          {ticks.map((t) => (
            <span key={t} data-tick className="absolute right-2 -translate-y-1/2 whitespace-nowrap" style={{ top: `${y(t)}%` }}>
              {tickText(t, step, unit)}
            </span>
          ))}
        </div>
        <div className="relative h-40 min-w-0 flex-1 sm:h-52">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 h-full w-full overflow-visible">
            {ticks.map((t) => (
              <line key={t} x1={0} x2={100} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" strokeDasharray={t === 0 ? undefined : "3 3"} />
            ))}
            {children}
          </svg>
          {overlay}
        </div>
      </div>
      <div aria-hidden className="text-muted-foreground ml-12 mt-1 flex justify-between gap-2">
        <span>{first}</span>
        <span>{last}</span>
      </div>
    </div>
  );
}

/** A running total, with the fall from the earlier high shaded. */
function RunningChart({ curve, testId, summary, unit }: { curve: RCurve; testId: string; summary: string; unit?: string }) {
  const pts = curve.points;
  const peaks: number[] = [];
  let peak = 0;
  for (const p of pts) {
    peak = Math.max(peak, p.cum);
    peaks.push(peak);
  }
  const vals = [0, ...pts.map((p) => p.cum), ...peaks];
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals));
  const y = scale(ticks[0]!, ticks.at(-1)!, 100, 0);
  const x = scale(1, Math.max(2, pts.length), 0, 100);
  const line = pts.map((p) => `${x(p.i).toFixed(2)},${y(p.cum).toFixed(2)}`).join(" ");
  const shade = `${pts.map((p, i) => `${x(p.i).toFixed(2)},${y(peaks[i]!).toFixed(2)}`).join(" ")} ${[...pts].reverse().map((p) => `${x(p.i).toFixed(2)},${y(p.cum).toFixed(2)}`).join(" ")}`;
  return (
    <ChartFrame testId={testId} summary={summary} ticks={ticks} y={y} unit={unit} first="trade 1" last={`trade ${pts.length}`}>
      <polygon points={shade} fill="var(--bad)" opacity={0.25} />
      <polyline points={line} fill="none" stroke="var(--primary)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </ChartFrame>
  );
}

const countsOf = (c: RCurve): string => `${c.wins} wins, ${c.losses} losses`;

/** The running R total, with the drawdown from the earlier high shaded. */
export function RCurveChart({ curve }: { curve: RCurve }) {
  return <RunningChart curve={curve} testId="r-curve" unit="R" summary={`Running R after ${curve.points.length} booked trades: total ${curve.total.toFixed(2)}R, deepest drawdown ${curve.maxDd.toFixed(2)}R, ${countsOf(curve)}.`} />;
}

/** The running total of a curve added up in dollars. The words above it name the unit; the axis carries none. */
export function UsdCurveChart({ curve }: { curve: RCurve }) {
  return <RunningChart curve={curve} testId="usd-curve" summary={`Running result after ${curve.points.length} closed trades: ${usdSigned(curve.total)}, deepest fall ${usd(Math.abs(curve.maxDd))}, ${countsOf(curve)}.`} />;
}

interface Bar {
  key: string;
  value: number;
  fill: string;
  text: string;
}

/** Bars rising and falling from zero, with value labels when they fit. */
function Bars({ testId, summary, bars, unit, first, last }: { testId?: string; summary: string; bars: Bar[]; unit?: string; first: string; last: string }) {
  const vals = bars.map((b) => b.value);
  const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals));
  const y = scale(ticks[0]!, ticks.at(-1)!, 100, 0);
  const slot = 100 / Math.max(1, bars.length);
  // A few bars stay bars, not slabs: never wider than a twelfth of the plot.
  const bw = Math.min(slot * 0.7, 100 / 12);
  const labels = valueLabelClass(bars.length);
  return (
    <ChartFrame
      testId={testId}
      summary={summary}
      ticks={ticks}
      y={y}
      unit={unit}
      first={first}
      last={last}
      overlay={
        labels === null
          ? null
          : bars.map((b, i) => (
              <span
                key={b.key}
                aria-hidden
                data-value-label
                className={cn("text-foreground absolute -translate-x-1/2 whitespace-nowrap tabular-nums", b.value >= 0 ? "-translate-y-full pb-0.5" : "pt-0.5", labels)}
                style={{ left: `${slot * i + slot / 2}%`, top: `${y(b.value)}%` }}
              >
                {b.text}
              </span>
            ))
      }
    >
      {bars.map((b, i) => (
        <rect key={b.key} x={slot * i + (slot - bw) / 2} y={Math.min(y(0), y(b.value))} width={bw} height={Math.max(0.5, Math.abs(y(b.value) - y(0)))} fill={b.fill} />
      ))}
    </ChartFrame>
  );
}

const signedR = (r: number): string => `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(2)}R`;

/** One bar per trade, up for a win and down for a loss. A bar is not named: no trade is. */
export function RBars({ curve }: { curve: RCurve }) {
  const pts = curve.points;
  const rs = pts.map((p) => p.r);
  return (
    <Bars
      testId="r-bars"
      summary={`R of each of ${pts.length} booked trades, from ${Math.min(...rs).toFixed(2)}R to ${Math.max(...rs).toFixed(2)}R.`}
      bars={pts.map((p) => ({ key: String(p.i), value: p.r, fill: p.r >= 0 ? "var(--good)" : "var(--bad)", text: signedR(p.r) }))}
      unit="R"
      first="trade 1"
      last={`trade ${pts.length}`}
    />
  );
}

/** A bar per session for one named figure. The figure's own words name its unit; the axis carries none. */
export function SessionBars({ title, points }: { title: string; points: { session: string; value: number }[] }) {
  const vals = points.map((p) => p.value);
  const step = stepOf(niceTicks(Math.min(0, ...vals), Math.max(0, ...vals)));
  return (
    <Bars
      testId="session-bars"
      summary={`${title} by session: ${points.map((p) => `${p.session} ${p.value}`).join(", ")}.`}
      bars={points.map((p) => ({ key: p.session, value: p.value, fill: "var(--primary)", text: valueText(p.value, step) }))}
      first={points[0]?.session ?? ""}
      last={points.at(-1)?.session ?? ""}
    />
  );
}
