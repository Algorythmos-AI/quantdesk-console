// Ported from trading-lab-research@96b66c09 dashboard/src/lib/r-curve.ts; changes: none to the logic; added `MIN_TRADES` and `drawableCurve`, the Trades page's rules in one place.
/**
 * A desk's closed trades as a running R curve: the running total after each trade and how far it stands below the
 * earlier high (the drawdown, zero or below). SAFE figures only: an index, a day and an R multiple per trade.
 *
 * Trades with no R are skipped rather than counted as zero, so a gap in the data never bends the line.
 */
export interface RTrade {
  day: string | null;
  r: number | null;
  /** A short code for the tooltip (a rule code), never a symbol. */
  code?: string | null;
  /** False for a trade not yet booked: it is not drawn. Absent means booked. */
  booked?: boolean | null;
}

export interface RCurvePoint {
  i: number;
  day: string;
  r: number;
  cum: number;
  dd: number;
  code: string | null;
}

export interface RCurve {
  points: RCurvePoint[];
  total: number;
  /** The deepest drawdown, zero or below. */
  maxDd: number;
  wins: number;
  losses: number;
}

const round = (n: number) => Math.round(n * 1e4) / 1e4;

export function rCurve(trades: readonly RTrade[], fmtDay: (d: string | null) => string = (d) => d ?? "—"): RCurve {
  let cum = 0;
  let peak = 0;
  let maxDd = 0;
  let wins = 0;
  let losses = 0;
  const points: RCurvePoint[] = [];
  for (const t of trades) {
    if (typeof t.r !== "number" || !Number.isFinite(t.r)) continue;
    cum = round(cum + t.r);
    peak = Math.max(peak, cum);
    const dd = round(Math.min(0, cum - peak));
    maxDd = Math.min(maxDd, dd);
    if (t.r > 0) wins += 1;
    else if (t.r < 0) losses += 1;
    points.push({ i: points.length + 1, day: fmtDay(t.day), r: t.r, cum, dd, code: t.code ?? null });
  }
  return { points, total: cum, maxDd, wins, losses };
}

/** Under this many booked trades a curve says nothing, so none is drawn. */
export const MIN_TRADES = 2;

/** The Trades page's rules: booked trades only, and nothing at all under two of them. */
export function drawableCurve(trades: readonly RTrade[], fmtDay?: (d: string | null) => string): RCurve | null {
  const booked = trades.filter((t) => t.booked !== false);
  const c = rCurve(booked, fmtDay);
  return c.points.length >= MIN_TRADES ? c : null;
}
