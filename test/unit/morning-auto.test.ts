import { describe, expect, it, vi } from "vitest";
import { autoOf } from "@/lib/morning-auto";
import { READ_FAILED, standingView, switchHead, type StandingRead } from "@/lib/standing-switch";
import { autoAnswer, KILLS_READ } from "../mock-api/auto";

const apiGet = vi.fn();
vi.mock("@/lib/api", () => ({ apiGet: (path: string) => apiGet(path) }));
const { readStanding } = await import("@/lib/standing-read");

// What the morning page takes from the state of automatic arming: the Switch page's own reading of it, and no other.
const NOW = Date.parse("2027-02-10T07:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const read = (auto: unknown, asOf: string | null = iso(NOW - 2_000)): StandingRead => ({ ok: true, view: standingView(auto === undefined ? {} : { kill: KILLS_READ, auto }), asOf });
const GRANTED = { granted: true, granted_at: iso(NOW - 3_600_000), figures_match: true, figures_checked_at: iso(NOW - 60_000) };
/** The order service has reported since that yes, long enough after it. */
const REPORTED = { reported_at: iso(NOW - 20_000) };
const on = autoAnswer(GRANTED, { state: "on", ...REPORTED });

describe("automatic arming on the morning page", () => {
  it("each state the api gives, in the word the Switch page has for it", () => {
    const cases: [string, unknown][] = [
      ["on", on],
      ["off", autoAnswer()],
      ["suspended", autoAnswer(GRANTED, { state: "suspended", reason_code: "LATCH", since: iso(NOW - 60_000), ...REPORTED })],
      ["unreported", autoAnswer(GRANTED, { state: "not_known" })],
      ["limits_differ", autoAnswer({ ...GRANTED, figures_match: false }, { state: "on" })],
    ];
    for (const [state, auto] of cases) {
      const r = read(auto);
      expect(autoOf(r, NOW).state).toBe(state);
      expect(autoOf(r, NOW).chip?.word).toBe(switchHead(r.view, "current").word);
    }
  });
  it("is never drawn green: it is not a result of the night", () => {
    expect(switchHead(read(on).view, "current").tone).toBe("good");
    expect(autoOf(read(on), NOW).chip).toEqual({ word: "On", tone: "neutral", unknown: false });
    const differs = autoOf(read(autoAnswer({ ...GRANTED, figures_match: false }, { state: "on" })), NOW);
    expect(differs).toMatchObject({ state: "limits_differ", chip: { word: "Limits differ", tone: "warn", unknown: false } });
  });
  it("an answer that does not have it is not known, as on the Switch page, and so is one that cannot be read", () => {
    expect(autoOf(read(undefined), NOW)).toMatchObject({ state: "not_known", chip: { word: "Not known", tone: "warn", unknown: true } });
    for (const broken of [{}, null, "on", { granted: true }, { switch: { state: "ON" } }, autoAnswer({ granted: false }, { state: "on" }), autoAnswer(GRANTED, { state: "off" })]) expect(autoOf(read(broken), NOW).state).toBe("not_known");
  });
  it("a read that failed is not known", () => {
    expect(autoOf({ ok: false, reason: "unavailable", view: READ_FAILED }, NOW)).toMatchObject({ state: "not_known", chip: { word: "Not known", unknown: true } });
  });
  it("an old answer, or one of no known age, decides nothing and keeps the Switch page's word", () => {
    for (const auto of [on, autoAnswer()]) {
      const late = read(auto, iso(NOW - 3_600_000));
      expect(autoOf(late, NOW).state).toBe("late");
      expect(autoOf(late, NOW).chip?.word).toBe(switchHead(late.view, "late").word);
      const undated = read(auto, null);
      expect(autoOf(undated, NOW).state).toBe("late");
      expect(autoOf(undated, NOW).chip?.word).toBe(switchHead(undated.view, "unknown").word);
    }
  });
  it("an old answer still tells what it said, and every answer whether it says that a yes stands", () => {
    const suspended = (over: object) => autoAnswer({ ...GRANTED, ...over }, { state: "suspended", reason_code: "LATCH", since: iso(NOW - 60_000), ...REPORTED });
    expect(autoOf(read(on, iso(NOW - 3_600_000)), NOW)).toMatchObject({ state: "late", said: { arming: "on", granted: true } });
    expect(autoOf(read(suspended({}), iso(NOW - 3_600_000)), NOW)).toMatchObject({ state: "late", said: { arming: "suspended", granted: true } });
    for (const granted of [true, false, null]) expect(autoOf(read(suspended({ granted })), NOW)).toMatchObject({ state: "suspended", said: { arming: "suspended", granted } });
    expect(autoOf(read(undefined), NOW).said).toEqual({ arming: "not_known", granted: null });
  });
  it("an answer that carries a field that must never be drawn is not read at all, whatever it says of the switch", async () => {
    const as_of = iso(NOW - 2_000);
    for (const data of [{ as_of, auto: on, headlines: ["x"] }, { as_of, auto: { ...on, statement: "x" } }]) {
      apiGet.mockResolvedValueOnce({ ok: true, data });
      expect(await readStanding()).toEqual({ ok: false, reason: "invalid", view: READ_FAILED });
    }
  });
  it("the read makes the same of an answer with no `auto`, an empty one and an error as of one that cannot be read", async () => {
    const after = async (data: unknown) => {
      apiGet.mockResolvedValueOnce({ ok: true, data });
      return autoOf(await readStanding(), NOW).state;
    };
    const as_of = iso(NOW - 2_000);
    expect(await after({ as_of, auto: on })).toBe("on");
    for (const data of [{ as_of }, {}, { detail: "x" }, { as_of, auto: null }, { as_of, auto: {} }, null, "x", []]) expect(await after(data)).toBe("not_known");
  });
});
