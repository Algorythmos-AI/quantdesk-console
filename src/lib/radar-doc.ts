import type { PreMarketRadarEditionPublishedByTheStocksdeltaRadarAfterEachRun as RadarDoc } from "@/gen/ingest_radar";
import { docPrice, signed } from "./format";
import { nyInstant } from "./ny";
import { figure, isDay, PCT_BELOW, plain } from "./radar";
import { isRadarDoc } from "./schemas";

// A radar edition as the page may draw it. The document comes from an outside routine and is not trusted: it is held
// to its contract whole, its words are cleaned (`plain`), its figures bounded (`figure`), its lists cut to a length a
// page can draw with the rest counted, and its web address and the broker's list numbers go no further than this file.

/** Rows that are drawn, and how many were left out. */
export interface Part<T> {
  rows: T[];
  cut: number;
}
export interface RadarNote {
  label: string | null;
  text: string | null;
  source: string | null;
  date: string | null;
  confidence: string | null;
}
export interface RadarName {
  symbol: string;
  company: string | null;
  price: number | null;
  changePct: number | null;
  support: number | null;
  resistance: number | null;
  tag: "new" | "risk" | null;
  stance: string | null;
  lists: Part<string>;
  why: string | null;
  /** The other figures the edition gives for the name, labelled; one it does not give is not here. */
  more: { label: string; text: string }[];
  notes: Part<RadarNote>;
}
export interface RadarEvent {
  /** Null when the date does not exist. */
  day: string | null;
  time: string | null;
  /** A time was given and is no time of day. */
  timeUnread: boolean;
  /** The instant, when both the date and the time can be read. */
  at: string | null;
  label: string;
  kind: string | null;
  impact: "high" | "medium" | "low" | null;
}
export interface RadarView {
  day: string;
  asOf: string | null;
  title: string | null;
  pricesAsOf: string | null;
  /** The edition names a fuller report on another site. Its address is not handed on. */
  namesReport: boolean;
  summary: string | null;
  regime: string | null;
  regimeWord: "risk-on" | "neutral" | "risk-off" | null;
  footnote: string | null;
  gauges: Part<{ label: string; value: string | null; change: number | null; unit: "pct" | "pts" | null; better: "up" | "down" | null; note: string | null }> | null;
  names: Part<RadarName> | null;
  lists: Part<{ name: string; note: string | null; symbols: Part<string> | null }> | null;
  avoid: Part<{ symbols: string | null; price: string | null; why: string | null }> | null;
  calendar: Part<RadarEvent> | null;
  scorecardDay: string | null;
  /** The scorecard names a session, and it is no date that exists. */
  scorecardDayUnread: boolean;
  scorecard: Part<{ list: string; avg: number | null; benchmark: string | null; benchmarkMove: number | null; hits: { n: number; of: number } | null; hitLabel: string | null }> | null;
  /** The parts this edition does not carry, which is not the same as carrying them empty. */
  absent: string[];
  /** Symbols with more than one row among the names. */
  repeated: string[];
  /** Figures that were given and cannot be right: a dash in a column, left out elsewhere. */
  badFigures: number;
}

export const NAMES_AT_MOST = 200;
/** Characters of names and notes together: the page is drawn again every few seconds, so it may not weigh megabytes. */
const NAMES_TEXT_AT_MOST = 500_000;
const ROWS_AT_MOST = 60;
const NOTES_AT_MOST = 12;

const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const part = <A, B>(v: readonly A[] | null | undefined, most: number, f: (a: A) => B): Part<B> | null => (v == null ? null : { rows: v.slice(0, most).map(f), cut: Math.max(0, v.length - most) });
const NO_NAME = "(no name)";
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The api's answer for `day` as an edition of that day; null when it is another day's, another kind's, or does not fit. */
export function parseRadar(b: unknown, day: string): RadarView | null {
  if (!obj(b) || b.kind !== "radar" || b.session !== day) return null;
  const d: unknown = b.edition;
  if (!isRadarDoc(d) || d.edition_date !== day) return null;
  return viewOf(d);
}

function viewOf(d: RadarDoc): RadarView {
  let badFigures = 0;
  const num = (v: number | null | undefined, below?: number): number | null => {
    const n = figure(v, below);
    if (n === null && v != null) badFigures += 1;
    return n;
  };
  const cost = (v: number | null | undefined): number | null => {
    const n = num(v);
    if (n === null || n > 0) return n;
    badFigures += 1;
    return null;
  };
  const move = (v: number | null | undefined) => num(v, PCT_BELOW);
  const line = (v: unknown): string | null => plain(v)?.replace(/\n+/g, " ") ?? null;

  /** "3 of 5"; more hits than there were names is a fault, counted as one. */
  const hitsOf = (n: number | null | undefined, of: number | null | undefined) => {
    if (n == null || of == null) return null;
    if (n <= of) return { n, of };
    badFigures += 1;
    return null;
  };
  const nameOf = (t: NonNullable<RadarDoc["tickers"]>[number]): RadarName => {
    const more: RadarName["more"] = [];
    const add = (label: string, n: number | null, text: (n: number) => string) => {
      if (n !== null) more.push({ label, text: text(n) });
    };
    const pct = (n: number) => `${signed(n)}%`;
    const two = (n: number) => n.toFixed(2);
    add("Before the open", cost(t.premarket_price), docPrice);
    add("Support 2", cost(t.support_2), docPrice);
    add("To support", move(t.to_support_pct), pct);
    add("To resistance", move(t.to_resistance_pct), pct);
    add("52-week high", cost(t.high_52w), docPrice);
    add("From the high", move(t.off_high_pct), pct);
    add("Moving average (10)", cost(t.ma10), docPrice);
    add("Moving average (20)", cost(t.ma20), docPrice);
    add("Moving average (40)", cost(t.ma40), docPrice);
    add("Moving averages it is above", num(t.above_mas), String);
    add("Relative strength (13)", num(t.rs13), two);
    add("Relative strength (26)", num(t.rs26), two);
    add("Volume ratio", num(t.volume_ratio), two);
    add("Evidence grade (1 to 3)", num(t.evidence_grade), String);
    add("Chart grade (1 to 3)", num(t.chart_grade), String);
    return {
      symbol: line(t.symbol) ?? NO_NAME,
      company: line(t.company),
      price: cost(t.price),
      changePct: move(t.change_pct),
      support: cost(t.support),
      resistance: cost(t.resistance),
      tag: t.tag ?? null,
      stance: line(t.stance),
      lists: part(t.lists, NOTES_AT_MOST, (x) => line(x) ?? NO_NAME) ?? { rows: [], cut: 0 },
      why: plain(t.why),
      more,
      notes: part(t.notes, NOTES_AT_MOST, (n) => ({ label: line(n.label), text: plain(n.text), source: line(n.source), date: line(n.date), confidence: n.confidence ?? null })) ?? { rows: [], cut: 0 },
    };
  };

  const eventOf = (e: NonNullable<RadarDoc["calendar"]>[number]): RadarEvent => {
    const day = isDay(e.date) ? e.date : null;
    const t = HHMM.exec(e.time_et ?? "");
    return {
      day,
      time: t ? t[0] : null,
      timeUnread: e.time_et != null && t === null,
      at: day !== null && t ? new Date(nyInstant(day, Number(t[1]), Number(t[2]))).toISOString() : null,
      label: line(e.label) ?? NO_NAME,
      kind: e.kind ?? null,
      impact: e.impact ?? null,
    };
  };
  // A date that does not exist goes last, and within a day an event with no time goes after those that have one.
  const order = (e: RadarEvent) => `${e.day ?? "9999-99-99"} ${e.time ?? "99:99"}`;

  const names = part(d.tickers, NAMES_AT_MOST, nameOf);
  if (names) {
    let left = NAMES_TEXT_AT_MOST;
    const fits = names.rows.findIndex((n) => (left -= JSON.stringify(n).length) < 0);
    if (fits >= 0) names.cut += names.rows.splice(fits).length;
  }
  const calendar = part(d.calendar, ROWS_AT_MOST, eventOf);
  calendar?.rows.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const t of d.tickers ?? []) {
    const s = line(t.symbol) ?? NO_NAME;
    (seen.has(s) ? repeated : seen).add(s);
  }

  const parts = {
    summary: plain(d.summary),
    regime: plain(d.regime),
    gauges: part(d.gauges, ROWS_AT_MOST, (g) => ({ label: line(g.label) ?? NO_NAME, value: line(g.value), change: num(g.change), unit: g.change_unit ?? null, better: g.better ?? null, note: line(g.note) })),
    lists: part(d.lists, ROWS_AT_MOST, (l) => ({ name: line(l.name) ?? NO_NAME, note: plain(l.note), symbols: part(l.symbols, NAMES_AT_MOST, (s) => line(s) ?? NO_NAME) })),
    avoid: part(d.avoid, ROWS_AT_MOST, (a) => ({ symbols: line(a.symbols), price: line(a.price), why: plain(a.why) })),
    scorecard: part(d.scorecard, ROWS_AT_MOST, (s) => ({
      list: line(s.list) ?? NO_NAME,
      avg: move(s.avg_move_pct),
      benchmark: line(s.benchmark),
      benchmarkMove: move(s.benchmark_move_pct),
      hits: hitsOf(s.hits, s.total),
      hitLabel: line(s.hit_label),
    })),
  };
  const absent = [
    parts.summary === null && "the summary",
    parts.regime === null && d.regime_word == null && "the market's mood",
    parts.gauges === null && "the gauges",
    names === null && "the names",
    parts.lists === null && "the lists",
    parts.scorecard === null && "the scorecard",
    parts.avoid === null && "the avoid list",
    calendar === null && "the calendar",
    plain(d.prices_as_of) === null && "the time of its prices",
  ].filter((x): x is string => x !== false);

  return {
    ...parts,
    day: d.edition_date,
    asOf: d.as_of,
    title: line(d.title),
    pricesAsOf: line(d.prices_as_of),
    namesReport: d.report_url != null,
    regimeWord: d.regime_word ?? null,
    footnote: plain(d.footnote),
    names,
    calendar,
    scorecardDay: d.scorecard_session != null && isDay(d.scorecard_session) ? d.scorecard_session : null,
    scorecardDayUnread: d.scorecard_session != null && !isDay(d.scorecard_session),
    absent,
    repeated: [...repeated],
    badFigures,
  };
}
