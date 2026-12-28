import { describe, expect, it } from "vitest";
import radarSchema from "@contracts/ingest_radar.schema.json";
import { parseRadar } from "@/lib/radar-doc";
import { radarEdition, setRadar } from "../mock-api/radar";
import { radarAnswer, radarDoc, usualTime } from "../fixtures/radar";

const DAY = "2027-01-13";
const doc = (over: Record<string, unknown> = {}) => radarDoc(DAY, usualTime(DAY), over);
const parse = (over: Record<string, unknown> = {}) => parseRadar(radarAnswer(DAY, doc(over)), DAY);

describe("a radar edition from the api", () => {
  it("is read with its names in the document's order", () => {
    const v = parse()!;
    expect(v.day).toBe(DAY);
    expect(v.names!.rows.map((n) => n.symbol)).toEqual(["AAA", "BBB", "MMM", "CCC", "ZZZ"]);
    expect(v.names!.rows[0]).toMatchObject({ company: "Alder Robotics", price: 102.5, changePct: 1.24, tag: "new" });
    expect(v.names!.rows[4]).toMatchObject({ company: null, price: null, changePct: null, why: null });
    expect(v.absent).toEqual([]);
  });
  it("is refused when the answer, or the document in it, is for another day or another kind", () => {
    expect(parseRadar(radarAnswer(DAY, doc()), "2027-01-12")).toBeNull();
    expect(parseRadar(radarAnswer(DAY, doc(), { session: "2027-01-12" }), DAY)).toBeNull();
    expect(parseRadar(radarAnswer(DAY, radarDoc("2027-01-12", usualTime(DAY))), DAY)).toBeNull();
    expect(parseRadar(radarAnswer(DAY, doc(), { kind: "options" }), DAY)).toBeNull();
    expect(parseRadar(radarAnswer(DAY, doc({ schema: "stocksdelta/options" })), DAY)).toBeNull();
    for (const b of [null, [], {}, { kind: "radar", session: DAY }]) expect(parseRadar(b, DAY)).toBeNull();
  });
  it("is refused whole when it does not fit the contract", () => {
    expect(parse({ surprise: 1 })).toBeNull();
    expect(parse({ regime_word: "all clear" })).toBeNull();
    expect(parse({ tickers: [{ symbol: "aaa<b>" }] })).toBeNull();
  });
  it("tells a part it does not carry from a part that is empty", () => {
    const v = parse({ avoid: null, scorecard: undefined, calendar: [], tickers: [] })!;
    expect(v.absent).toEqual(["the scorecard", "the avoid list"]);
    expect(v.avoid).toBeNull();
    expect(v.calendar).toEqual({ rows: [], cut: 0 });
    expect(v.names).toEqual({ rows: [], cut: 0 });
  });
  it("with only what the contract requires is still an edition, every other part named as absent", () => {
    const v = parseRadar(radarAnswer(DAY, { schema: "stocksdelta/radar", run_id: null, as_of: null, edition_date: DAY }), DAY)!;
    expect(v.asOf).toBeNull();
    expect(v.names).toBeNull();
    expect(v.absent).toHaveLength(9);
  });
  it("never hands on the web address or the broker's list number, only that a report was named", () => {
    const host = radarSchema.properties.report_url.pattern.replace(/[\\^]/g, "");
    const v = parse({ report_url: `${host}report-7f3a` })!;
    expect(v.namesReport).toBe(true);
    expect(JSON.stringify(v)).not.toContain("report-7f3a");
    expect(JSON.stringify(v)).not.toContain("987654");
    expect(parse()!.namesReport).toBe(false);
  });
  it("counts figures it cannot read, and draws no price at or below zero", () => {
    const v = parse({ tickers: [{ symbol: "AAA", price: -4, change_pct: 1e300 }, { symbol: "BBB", price: 0 }] })!;
    expect(v.names!.rows.map((n) => n.price)).toEqual([null, null]);
    expect(v.names!.rows[0]!.changePct).toBeNull();
    expect(v.badFigures).toBe(3);
  });
  it("names a symbol that is listed more than once", () => {
    expect(parse({ tickers: [{ symbol: "AAA", price: 10 }, { symbol: "AAA", price: 20 }, { symbol: "BBB" }] })!.repeated).toEqual(["AAA"]);
    expect(parse()!.repeated).toEqual([]);
  });
  it("draws a very long list to a limit and says how many were left out", () => {
    const v = parse({ tickers: Array.from({ length: 450 }, (_, i) => ({ symbol: `A${i}` })) })!;
    expect(v.names!.rows).toHaveLength(200);
    expect(v.names!.cut).toBe(250);
  });
  it("leaves names out, and counts them, before their notes weigh too much to draw", () => {
    const v = parse({ tickers: Array.from({ length: 180 }, (_, i) => ({ symbol: `A${i}`, notes: Array.from({ length: 12 }, () => ({ text: "n".repeat(1500) })) })) })!;
    expect(v.names!.rows.length + v.names!.cut).toBe(180);
    expect(JSON.stringify(v).length).toBeLessThan(600_000);
    expect(v.names!.rows.length).toBeGreaterThan(10);
  });
  it("names a repeated symbol even when its second row is left out", () => {
    expect(parse({ tickers: [...Array.from({ length: 249 }, (_, i) => ({ symbol: `S${i}` })), { symbol: "S0" }] })!.repeated).toEqual(["S0"]);
  });
  it("cuts a name's own lists too, and says how many were left out", () => {
    const v = parse({ tickers: [{ symbol: "AAA", lists: Array.from({ length: 20 }, (_, i) => `LIST ${i}`) }] })!;
    expect(v.names!.rows[0]!.lists).toMatchObject({ cut: 8 });
    expect(v.names!.rows[0]!.lists.rows).toHaveLength(12);
  });
  it("never draws a price under a cent as nothing", () => {
    const more = parse({ tickers: [{ symbol: "AAA", premarket_price: 0.004 }] })!.names!.rows[0]!.more;
    expect(more).toEqual([{ label: "Before the open", text: "under 0.01" }]);
  });
  it("counts a bad figure wherever it stands", () => {
    expect(parse({ tickers: [{ symbol: "AAA", premarket_price: 0, rs13: 1e9 }], gauges: [{ label: "G", value: "1", change: 1e9 }], scorecard: [{ list: "L", benchmark_move_pct: 1e9 }] })!.badFigures).toBe(4);
  });
  it("tells a scorecard day that is no date from one that is not given", () => {
    expect(parse({ scorecard_session: "2027-02-31" })).toMatchObject({ scorecardDay: null, scorecardDayUnread: true });
    expect(parse()).toMatchObject({ scorecardDay: null, scorecardDayUnread: false });
  });
  it("cleans every word it hands on", () => {
    const evil = "ok\u202Eevil\u200B";
    const v = parse({
      title: evil, summary: evil, regime: evil, footnote: evil, prices_as_of: evil,
      gauges: [{ label: evil, value: evil, note: evil }],
      lists: [{ name: evil, note: evil, symbols: [evil] }],
      tickers: [{ symbol: "AAA", company: evil, stance: evil, why: evil, lists: [evil], notes: [{ label: evil, text: evil, source: evil, date: evil }] }],
      avoid: [{ symbols: evil, price: evil, why: evil }],
      calendar: [{ date: DAY, label: evil }],
      scorecard: [{ list: evil, benchmark: evil, hit_label: evil }],
    })!;
    expect(JSON.stringify(v)).not.toMatch(/[\u202A-\u202E\u200B]/);
    expect(v.summary).toBe("okevil");
  });
  it("orders the calendar by day and time and calls a date or time that does not exist unknown", () => {
    const v = parse({ calendar: [{ date: "2027-01-14", label: "c" }, { date: DAY, time_et: "14:00", label: "b" }, { date: DAY, time_et: "08:30", label: "a" }, { date: "2027-02-31", label: "x" }, { date: DAY, time_et: "25:99", label: "y" }] })!;
    expect(v.calendar!.rows.map((r) => r.label)).toEqual(["a", "b", "y", "c", "x"]);
    expect(v.calendar!.rows[0]).toMatchObject({ day: DAY, time: "08:30", at: "2027-01-13T13:30:00.000Z" });
    expect(v.calendar!.rows[2]).toMatchObject({ time: null, timeUnread: true, at: null });
    expect(v.calendar!.rows[4]!.day).toBeNull();
  });
  it("does not draw more hits than there were names", () => {
    const v = parse({ scorecard: [{ list: "L", hits: 7, total: 5 }, { list: "M", hits: 2, total: 5 }, { list: "N", hits: 2 }] })!;
    expect(v.scorecard!.rows.map((r) => r.hits)).toEqual([null, { n: 2, of: 5 }, null]);
  });
  it("reads every edition the browser tests serve as good, so none of them passes by being refused", () => {
    const day = "2027-01-13";
    const now = Date.parse("2027-01-13T16:00:00Z");
    for (const mode of ["default", "sparse", "hostile", "empty", "many", "wide"] as const) {
      setRadar({ mode });
      expect(parseRadar(radarEdition(day, day, now).body, day), mode).not.toBeNull();
    }
    for (const mode of ["wrong_date", "wrong_kind", "off_contract"] as const) {
      setRadar({ mode });
      expect(parseRadar(radarEdition(day, day, now).body, day), mode).toBeNull();
    }
    setRadar({});
  });
});
