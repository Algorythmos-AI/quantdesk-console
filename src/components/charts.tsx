import type { RCurve } from "@/lib/r-curve";

// Charts are hand-written SVG: no chart library, no symbol anywhere in them. Each carries a text summary for a screen reader.
const W = 640;
const H = 220;
const PAD = { l: 44, r: 12, t: 12, b: 26 };

function scale(min: number, max: number, a: number, b: number) {
  const span = max - min || 1;
  return (v: number) => a + ((v - min) / span) * (b - a);
}

/** The running R total, with the drawdown from the earlier high shaded. */
export function RCurveChart({ curve }: { curve: RCurve }) {
  const pts = curve.points;
  const peaks: number[] = [];
  let peak = 0;
  for (const p of pts) {
    peak = Math.max(peak, p.cum);
    peaks.push(peak);
  }
  const ys = [0, ...pts.map((p) => p.cum), ...peaks];
  const x = scale(1, Math.max(2, pts.length), PAD.l, W - PAD.r);
  const y = scale(Math.min(...ys), Math.max(...ys), H - PAD.b, PAD.t);
  const line = pts.map((p) => `${x(p.i).toFixed(1)},${y(p.cum).toFixed(1)}`).join(" ");
  const shade = `${pts.map((p, i) => `${x(p.i).toFixed(1)},${y(peaks[i]!).toFixed(1)}`).join(" ")} ${[...pts].reverse().map((p) => `${x(p.i).toFixed(1)},${y(p.cum).toFixed(1)}`).join(" ")}`;
  const summary = `Running R after ${pts.length} booked trades: total ${curve.total.toFixed(2)}R, deepest drawdown ${curve.maxDd.toFixed(2)}R, ${curve.wins} wins, ${curve.losses} losses.`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="h-auto w-full" data-testid="r-curve">
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--border)" strokeDasharray="4 4" />
      <polygon points={shade} fill="var(--bad)" opacity={0.25} />
      <polyline points={line} fill="none" stroke="var(--primary)" strokeWidth={2} />
      <text x={4} y={y(0) + 4} fontSize={11} fill="var(--muted-foreground)">0R</text>
      <text x={PAD.l} y={H - 6} fontSize={11} fill="var(--muted-foreground)">trade 1</text>
      <text x={W - PAD.r} y={H - 6} fontSize={11} textAnchor="end" fill="var(--muted-foreground)">trade {pts.length}</text>
    </svg>
  );
}

/** One bar per trade, up for a win and down for a loss. A bar has no label: no trade is named. */
export function RBars({ curve }: { curve: RCurve }) {
  const pts = curve.points;
  const m = Math.max(1, ...pts.map((p) => Math.abs(p.r)));
  const y = scale(-m, m, H - PAD.b, PAD.t);
  const bw = Math.max(2, ((W - PAD.l - PAD.r) / pts.length) * 0.7);
  const x = scale(0, pts.length, PAD.l, W - PAD.r);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`R of each of ${pts.length} booked trades, from ${Math.min(...pts.map((p) => p.r)).toFixed(2)}R to ${Math.max(...pts.map((p) => p.r)).toFixed(2)}R.`} className="h-auto w-full" data-testid="r-bars">
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--border)" />
      {pts.map((p, i) => (
        <rect key={p.i} x={x(i) + 1} y={Math.min(y(0), y(p.r))} width={bw} height={Math.max(1, Math.abs(y(p.r) - y(0)))} fill={p.r >= 0 ? "var(--good)" : "var(--bad)"} />
      ))}
      <text x={4} y={y(m) + 10} fontSize={11} fill="var(--muted-foreground)">+{m.toFixed(1)}R</text>
      <text x={4} y={y(-m)} fontSize={11} fill="var(--muted-foreground)">−{m.toFixed(1)}R</text>
    </svg>
  );
}

/** A bar per session for one named figure. */
export function SessionBars({ title, points }: { title: string; points: { session: string; value: number }[] }) {
  const vals = points.map((p) => p.value);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const y = scale(lo, hi === lo ? lo + 1 : hi, H - PAD.b, PAD.t);
  const x = scale(0, points.length, PAD.l, W - PAD.r);
  const bw = Math.max(3, ((W - PAD.l - PAD.r) / Math.max(1, points.length)) * 0.7);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} by session: ${points.map((p) => `${p.session} ${p.value}`).join(", ")}.`} className="h-auto w-full">
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--border)" />
      {points.map((p, i) => (
        <rect key={p.session} x={x(i) + 1} y={Math.min(y(0), y(p.value))} width={bw} height={Math.max(1, Math.abs(y(p.value) - y(0)))} fill="var(--primary)" />
      ))}
      <text x={PAD.l} y={H - 6} fontSize={11} fill="var(--muted-foreground)">{points[0]?.session ?? ""}</text>
      <text x={W - PAD.r} y={H - 6} fontSize={11} textAnchor="end" fill="var(--muted-foreground)">{points.at(-1)?.session ?? ""}</text>
    </svg>
  );
}
