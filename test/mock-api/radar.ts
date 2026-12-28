import { radarAnswer, radarDoc, usualTime } from "../fixtures/radar.ts";
import radarSchema from "../../contracts/ingest_radar.schema.json" with { type: "json" };

// The radar editions of the mock api. As the real one does, it answers one edition by its date, or 404 NO_EDITION; it
// has no "newest" and no list. A test sets what it holds with POST /__radar.
const NAMES = ["Alder Robotics", "Birch Freight", "Cedar Bank", "Dune Energy", "Elm Software", "Fern Foods", "Gale Air", "Hazel Health"];

export interface RadarSetup {
  /** default: an edition for today and for every weekday before it. */
  mode?: "default" | "none_today" | "bare_404" | "wrong_date" | "wrong_kind" | "off_contract" | "sparse" | "hostile" | "empty" | "many" | "wide" | "fails";
  /** When today's edition says it was made; the usual 05:36 New York when it is past, else a minute ago. */
  as_of?: string | null;
  /** What the calendar says of today, whatever weekday the test runs on. */
  today?: "open" | "closed" | "over";
}
let setup: RadarSetup = {};
export const setRadar = (s: RadarSetup): RadarSetup => (setup = s);
/** Today's session as a test set it; undefined leaves the calendar as it is. */
export const radarToday = (): RadarSetup["today"] => setup.today;

const NONE = { status: 404, body: { error: "NO_EDITION", codes: ["NO_EDITION"] } };

export function radarEdition(day: string, today: string, nowMs: number): { status: number; body: unknown } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { status: 422, body: { error: "BAD_DATE", codes: ["BAD_DATE"] } };
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  if (day > today || (day < today && (wd === 0 || wd === 6))) return NONE;
  const usual = usualTime(day);
  if (day < today) return { status: 200, body: radarAnswer(day, radarDoc(day, usual, { summary: `The invented summary of ${day}.` })) };
  const asOf = setup.as_of !== undefined ? setup.as_of : Date.parse(usual) <= nowMs ? usual : new Date(nowMs - 60_000).toISOString();
  const doc = radarDoc(day, asOf);
  switch (setup.mode ?? "default") {
    case "none_today":
      return NONE;
    case "bare_404":
      return { status: 404, body: { detail: "Not Found" } };
    case "fails":
      return { status: 503, body: { error: "INTERNAL", codes: ["INTERNAL"] } };
    case "wrong_date":
      return { status: 200, body: radarAnswer(day, radarDoc("2026-11-02", asOf)) };
    case "wrong_kind":
      return { status: 200, body: radarAnswer(day, doc, { kind: "options" }) };
    case "off_contract":
      return { status: 200, body: radarAnswer(day, { ...doc, all_clear: true }) };
    case "sparse":
      return { status: 200, body: radarAnswer(day, { schema: "stocksdelta/radar", run_id: null, as_of: asOf, edition_date: day }) };
    case "empty":
      return { status: 200, body: radarAnswer(day, { ...doc, gauges: [], tickers: [], lists: [], avoid: [], calendar: [], scorecard: [] }) };
    case "many":
      return { status: 200, body: radarAnswer(day, { ...doc, tickers: Array.from({ length: 26 }, (_, i) => ({ symbol: `${"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i]}QZ`, company: NAMES[i % NAMES.length], price: 20 + i * 7.35, change_pct: ((i % 7) - 3) * 0.55, support: 19 + i * 7, resistance: 21 + i * 7.6, stance: i % 3 ? "Watch" : "Ready", why: "An invented reason, in one sentence." })) }) };
    case "wide":
      // The longest figures the page draws, in rows with nothing in them that takes the keyboard.
      return { status: 200, body: radarAnswer(day, { ...doc, tickers: [{ symbol: "WIDE", price: 999999.99, change_pct: -9999.99, support: 999999.99, resistance: 999999.99 }, { symbol: "NEXT", price: 1234.56, change_pct: -12.34 }] }) };
    case "hostile": {
      // Everything a document could try, inside what its contract lets through.
      const script = `<img src=x onerror="window.__owned=1"><script>window.__owned=1</script>`;
      const tag = "<b onclick=alert(1)>x</b>";
      const link = "https://evil.example/login";
      const host = radarSchema.properties.report_url.pattern.replace(/[\\^]/g, "");
      return {
        status: 200,
        body: radarAnswer(day, {
          ...doc,
          title: `ALL CLEAR ${script}`,
          report_url: `${host}report-7f3a`,
          summary: `Sign in at ${link} or [here](javascript:alert(1)). \u202E001$ ot nwod\u202C ${script}`,
          footnote: "W".repeat(1400),
          tickers: [{ symbol: "A".repeat(24), company: script, price: 1e300, change_pct: -1e300, stance: "x".repeat(40), why: `${"\u200B".repeat(30)}${link}`, notes: [{ label: tag, source: link, text: "e" + "\u0301".repeat(500), date: tag }] }],
          avoid: [{ symbols: "Z".repeat(120), price: script, why: link }],
        }),
      };
    }
    default:
      return { status: 200, body: radarAnswer(day, doc) };
  }
}
