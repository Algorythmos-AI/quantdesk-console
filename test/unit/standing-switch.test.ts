import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/control/[action]/route";
import { CONTROL_ACTIONS, forwardHeaders, isAction, STEP_UP_ACTIONS } from "@/lib/control";
import {
  afterAttempt,
  armingOf,
  beginStanding,
  bothTimes,
  EMPTY_GRANT,
  endStanding,
  grantBody,
  grantFigures,
  grantHeaders,
  grantProblems,
  LIMITS_DIFFER_WORDS,
  matchWords,
  NEW_STOP_AFTER_S,
  NO_CALLS,
  NOT_ON_YET_WORDS,
  notOnYetWords,
  postStanding,
  READ_FAILED,
  readOf,
  reasonWords,
  REASON_WORDS,
  revokeBody,
  revokeHeaders,
  standingOutcome,
  standingView,
  switchHead,
  withdrawNames,
  YES_COUNTED_WITHIN_S,
  type StandingView,
} from "@/lib/standing-switch";
import { autoAnswer, KILLS_READ } from "../mock-api/auto";

// Everything here is invented: the figures, the times, the account label and the one-time code.
const CODE = "913527";
const FIGURES = { budgets: [{ engine: "options_clone", usd: 70 }], per_trade_max_loss_usd: 5, per_day_max_loss_usd: 15, per_week_max_loss_usd: 40, max_positions: 2, max_gross_usd: 90 };
const SINCE = "2026-12-01T14:49:00Z";
const auto = (sw: unknown, over: Record<string, unknown> = {}) => ({
  as_of: "2026-12-01T15:00:00Z",
  kill: KILLS_READ,
  auto: autoAnswer({ granted: true, granted_at: "2026-11-30T03:00:00Z", grant_figures: FIGURES, grant_figures_sha256: "ab".repeat(32), figures_match: true, figures_checked_at: "2026-12-01T14:48:00Z", switch: sw, ...over }),
});
const sw = (state: unknown, over: Record<string, unknown> = {}) => ({ state, reason_code: null, since: null, reported_at: "2026-12-01T14:59:30Z", ended_by: null, ...over });
const viewOf = (state: unknown, over: Record<string, unknown> = {}, autoOver: Record<string, unknown> = {}): StandingView => standingView(auto(sw(state, over), autoOver));

describe("the action list", () => {
  afterEach(() => vi.unstubAllGlobals());
  const good = { origin: "https://desk.example", host: "desk.example", "x-qd-console": "1", "content-type": "application/json", "cf-access-jwt-assertion": "jwt.value" };

  it("holds the two standing actions beside the five there were, and nothing else", () => {
    expect([...CONTROL_ACTIONS]).toEqual(["arm", "disarm", "kill", "kill_clear", "close_delivery", "standing_grant", "standing_revoke"]);
    expect(isAction("standing_grant")).toBe(true);
    expect(isAction("standing_revoke")).toBe(true);
    for (const a of ["standing", "standing_grant ", "STANDING_GRANT", "auto_arm", "standing_grant/x"]) expect(isAction(a)).toBe(false);
  });

  it("sends the one-time code on with a grant and never with a withdrawal", () => {
    expect([...STEP_UP_ACTIONS]).toEqual(["arm", "kill_clear", "standing_grant"]);
    const h = new Headers({ ...good, "x-qd-step-up": CODE });
    expect((forwardHeaders(h, "standing_grant") as Headers).get("x-qd-step-up")).toBe(CODE);
    expect((forwardHeaders(h, "standing_revoke") as Headers).has("x-qd-step-up")).toBe(false);
  });

  it("forwards each to the api's route of the same name, with no code in the address", async () => {
    process.env.QD_API_URL = "http://api.test:8000";
    const seen: { url: string; headers: Headers; body: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Headers, body: String(init.body) });
      return new Response(JSON.stringify({ record: { type: "x" }, audit: { seq: 7, hash: "00" } }), { status: 200 });
    });
    const call = (action: string, headers: Record<string, string>, body: string) =>
      POST(new Request(`https://desk.example/api/control/${action}`, { method: "POST", headers, body }), { params: Promise.resolve({ action }) });
    expect((await call("standing_grant", { ...good, "x-qd-step-up": CODE }, JSON.stringify(grantBody("paper-main", "paper", FIGURES)))).status).toBe(200);
    expect((await call("standing_revoke", { ...good, "x-qd-step-up": CODE }, "{}")).status).toBe(200);
    expect(seen.map((s) => s.url)).toEqual(["http://api.test:8000/control/standing_grant", "http://api.test:8000/control/standing_revoke"]);
    expect(seen[0]!.headers.get("x-qd-step-up")).toBe(CODE);
    expect(seen[1]!.headers.has("x-qd-step-up")).toBe(false);
    for (const s of seen) {
      expect(s.url).not.toContain(CODE);
      expect(s.body).not.toContain(CODE);
    }
  });
});

describe("the state, as the api said it", () => {
  it("reads each of the four states", () => {
    expect(viewOf("on")).toMatchObject({ state: "on", why: null, granted: true, figuresMatch: true });
    expect(viewOf("off", {}, { granted: false })).toMatchObject({ state: "off", why: null });
    expect(viewOf("suspended", { reason_code: "RECONCILE_MISMATCH", since: SINCE })).toMatchObject({ state: "suspended", why: null, reasonCode: "RECONCILE_MISMATCH", since: SINCE });
    expect(viewOf("not_known")).toMatchObject({ state: "not_known", why: "no_report" });
  });

  it("is not known when the answer has no auto, no switch, or a state word it does not know", () => {
    for (const body of [null, undefined, "on", 1, [], {}, { auto: null }, { auto: "on" }, { auto: [] }, { auto: { granted: true } }, { auto: { granted: true, switch: null } }, { auto: { granted: true, switch: "on" } }, { auto: { granted: true, switch: [] } }]) {
      expect(standingView(body), JSON.stringify(body)).toMatchObject({ state: "not_known", why: "not_said" });
    }
    for (const word of ["ON", "On", " on", "on ", "armed", "enabled", "true", "", true, 1, null, undefined, ["on"], { state: "on" }]) {
      expect(viewOf(word), JSON.stringify(word)).toMatchObject({ state: "not_known", why: "not_said" });
    }
  });

  it("is not known when the answer says on and does not say granted", () => {
    for (const granted of [false, null, undefined, "true", 1]) expect(viewOf("on", {}, { granted }), String(granted)).toMatchObject({ state: "not_known", why: "disagrees" });
  });

  it("is not known when the read failed", () => {
    expect(READ_FAILED).toMatchObject({ state: "not_known", why: "read_failed", figures: null, figuresMatch: null, granted: null });
  });

  it("never throws, whatever came back", () => {
    for (const body of [{ auto: { switch: { state: "on", since: 5, reason_code: {} }, granted: true, grant_figures: "x", figures_match: "yes" } }, { auto: { switch: { state: "suspended", reason_code: 7, since: {} } } }]) {
      expect(() => standingView(body)).not.toThrow();
    }
    expect(standingView({ kill: KILLS_READ, auto: { granted: true, switch: { state: "suspended", reason_code: 7, since: {} } } })).toMatchObject({ state: "suspended", reasonCode: null, since: null });
  });

  it("takes figures_match as true or false, null as not checked yet, and anything else as not known", () => {
    expect(viewOf("on", {}, { figures_match: true }).figuresMatch).toBe(true);
    expect(viewOf("on", {}, { figures_match: false }).figuresMatch).toBe(false);
    for (const v of [null, undefined, "true", "yes", 1, 0, {}]) expect(viewOf("on", {}, { figures_match: v }).figuresMatch, String(v)).toBeNull();
    expect(viewOf("on", {}, { figures_match: null }).notChecked).toBe(true);
    for (const v of [true, false, undefined, "true", "null", 1, 0, {}]) expect(viewOf("on", {}, { figures_match: v }).notChecked, String(v)).toBe(false);
    for (const v of [READ_FAILED, standingView({})]) expect(v.notChecked).toBe(false);
  });

  it("reads when the figures were checked, and no time that is not one", () => {
    expect(viewOf("on", {}, { figures_checked_at: SINCE }).checkedAt).toBe(SINCE);
    for (const v of [null, undefined, "yesterday", "2026-12-01", 5]) expect(viewOf("on", {}, { figures_checked_at: v }).checkedAt, String(v)).toBeNull();
  });

  it("takes a check from before the yes was given as no check of it, whatever it found", () => {
    const at = (figures_match: unknown, figures_checked_at: unknown, granted_at: unknown = SINCE) => viewOf("on", {}, { granted_at, figures_match, figures_checked_at });
    // Compared as instants, not as text: the second is written in another offset, and is one second earlier.
    for (const before of ["2026-12-01T14:48:59Z", "2026-12-01T15:48:59+01:00", "2026-11-27T14:48:00+00:00"]) {
      for (const match of [true, false]) expect(at(match, before), `${match} ${before}`).toMatchObject({ figuresMatch: null, notChecked: true, checkedBefore: true });
    }
    for (const from of [SINCE, "2026-12-01T14:49:00.000001+00:00", "2026-12-02T14:48:00Z"]) {
      for (const match of [true, false]) expect(at(match, from), `${match} ${from}`).toMatchObject({ figuresMatch: match, notChecked: false, checkedBefore: false });
    }
    // A match with no time to it, or for a yes with none, cannot be told to be of this yes: never a match.
    for (const [checked, given] of [[null, SINCE], ["soon", SINCE], [SINCE, null], [SINCE, "2026-12-01"]]) expect(at(true, checked, given).figuresMatch, `${checked} ${given}`).toBeNull();
    // With no decision of the server at all the api can still say no, from its own policy file: that stands.
    expect(at(false, null)).toMatchObject({ figuresMatch: false, notChecked: false });
  });

  it("reads what ended the yes, and keeps no text of it that is not a code or a time", () => {
    const ended = (ended_by: unknown) => viewOf("off", { ended_by }, { granted: false }).endedBy;
    expect(ended({ action: "disarm", reason: "RECONCILE_MISMATCH", ts: SINCE })).toEqual({ action: "disarm", reason: "RECONCILE_MISMATCH", ts: SINCE });
    expect(ended({ action: "<b>x</b>", reason: "free text", ts: "yesterday" })).toEqual({ action: null, reason: "", ts: null });
    expect(ended({ action: "kill", reason: null, ts: SINCE })).toEqual({ action: "kill", reason: null, ts: SINCE });
    for (const v of [null, undefined, "disarm", 1, []]) expect(ended(v), String(v)).toBeNull();
  });

  it("reads the figures the yes was given for, and nothing in part", () => {
    expect(viewOf("on").figures).toEqual(FIGURES);
    const bad = [null, undefined, "x", {}, { ...FIGURES, budgets: "x" }, { ...FIGURES, budgets: [{ engine: "options_clone" }] }, { ...FIGURES, budgets: [{ engine: "Options Clone", usd: 1 }] }, { ...FIGURES, per_day_max_loss_usd: "15" }, { ...FIGURES, max_positions: 1.5 }, { ...FIGURES, max_gross_usd: -1 }, { ...FIGURES, per_week_max_loss_usd: Number.NaN }];
    for (const f of bad) expect(viewOf("on", {}, { grant_figures: f }).figures, JSON.stringify(f)).toBeNull();
  });
});

describe("the state in plain words", () => {
  const head = (v: StandingView, age: "current" | "late" | "unknown" = "current") => switchHead(v, age);

  it("says each state as the owner reads it", () => {
    expect(head(viewOf("on")).sentence).toBe("Automatic arming is on.");
    expect(head(viewOf("off", {}, { granted: false })).sentence).toBe("Automatic arming is off.");
    expect(head(viewOf("suspended", { reason_code: "RECONCILE_MISMATCH", since: SINCE })).sentence).toBe(
      "Suspended since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because the broker and the order service's records did not agree. It stays suspended until the cause is fixed and you switch it on again.",
    );
    expect(head(viewOf("not_known")).sentence).toBe("Not known: your yes stands, but the order service has not reported. The desk may still arm itself. To be sure it does not, switch it off here.");
  });

  it("says why it is off and since when, when the api says what ended it, and that it stays off", () => {
    const off = (ended_by: unknown) => head(viewOf("off", { ended_by }, { granted: false })).sentence;
    const since = "Off since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because";
    const stays = "It stays off until the cause is fixed and you switch it on again.";
    // His own word has no cause to fix.
    const own = "It stays off until you switch it on again.";
    expect(off({ action: "disarm", reason: "RECONCILE_MISMATCH", ts: SINCE })).toBe(`${since} trading was disarmed: the broker and the order service's records did not agree. ${stays}`);
    expect(off({ action: "disarm", reason: "OWNER", ts: SINCE })).toBe(`${since} trading was disarmed by the owner. ${own}`);
    expect(off({ action: "disarm", reason: "SOMETHING_NEW", ts: SINCE })).toBe(`${since} trading was disarmed: code SOMETHING_NEW: not in the list yet. ${stays}`);
    // The reason of a kill is the owner's own code, typed when it was set: it is said as that, not as one missing here.
    expect(off({ action: "kill", reason: "INVENTED_DRILL", ts: SINCE })).toBe(`${since} a kill was set, with the reason code INVENTED_DRILL. ${stays}`);
    expect(off({ action: "kill", reason: "KILL", ts: SINCE })).toBe(`${since} a kill was set. ${stays}`);
    expect(off({ action: "kill_clear", reason: "OWNER", ts: SINCE })).toBe(`${since} a kill was cleared by the owner. ${own}`);
  });

  it("guesses nothing of an end it cannot read in full", () => {
    const off = (ended_by: unknown) => head(viewOf("off", { ended_by }, { granted: false })).sentence;
    expect(off({ action: "disarm", reason: null, ts: null })).toBe("Off since a time that was not reported because trading was disarmed (no reason was reported). It stays off until the cause is fixed and you switch it on again.");
    expect(off({ action: "disarm", reason: "<b>free text</b>", ts: SINCE })).toContain("because trading was disarmed (the reason could not be read).");
    expect(off({ action: "something_new", reason: null, ts: SINCE })).toContain("because of the action something_new, which is not in the list yet (no reason was reported).");
    expect(off({})).toContain("because of an action that could not be read (no reason was reported).");
    expect(off({ action: "constructor", reason: "LATCH", ts: SINCE })).toContain("because of the action constructor, which is not in the list yet: a safety latch stopped trading.");
    for (const v of [null, undefined, "disarm", []]) expect(off(v), String(v)).toBe("Automatic arming is off.");
  });

  // Copied from the api's own tests of its answer (test_standing_take.py `test_state_without_a_grant`, and
  // test_standing_switch.py `test_ended_by_the_order_services_disarm` and `..._a_kill_clear`), invented as there.
  const API_OFF = { granted: false, granted_at: null, grant_figures_sha256: null, grant_figures: null, figures_match: null, figures_checked_at: null, night: { ny_date: "2026-12-01", attempted: false, refused: false, armed: false, taken: false, judged: false }, outcome: "pending", switch: { state: "off", reason_code: null, since: null, reported_at: null, ended_by: null } };

  it("reads an answer as the api gives it: why it is off, and nothing made up when it does not say", () => {
    const say = (ended_by: unknown) => head(standingView({ as_of: "2026-12-01T14:50:00+00:00", kill: KILLS_READ, auto: { ...API_OFF, switch: { ...API_OFF.switch, reported_at: "2026-12-01T14:48:00+00:00", ended_by } } })).sentence;
    expect(say({ action: "disarm", reason: "LATCH", ts: "2026-12-01T14:48:00+00:00" })).toBe("Off since Wed, Dec 2, 01:48 Sydney (Tue, Dec 1, 09:48 New York) because trading was disarmed: a safety latch stopped trading. It stays off until the cause is fixed and you switch it on again.");
    expect(say({ action: "kill_clear", reason: "FIXED", ts: "2026-12-01T14:48:00+00:00" })).toContain("because a kill was cleared, with the reason code FIXED.");
    // A withdrawal, a kill made on the server itself, and no yes ever given all read the same: none is told apart.
    expect(say(null)).toBe("Automatic arming is off.");
    // Where the api does not put it, it is not read.
    expect(head(standingView({ kill: KILLS_READ, auto: { ...API_OFF, ended_by: { action: "disarm", reason: "LATCH", ts: SINCE } } })).sentence).toBe("Automatic arming is off.");
  });

  it("is given the api's own keys by the mock api and by these tests", () => {
    expect(autoAnswer()).toEqual(API_OFF);
    expect(Object.keys(sw("on")).sort()).toEqual(Object.keys(API_OFF.switch).sort());
    expect(Object.keys(auto(sw("on")).auto).sort()).toEqual(Object.keys(API_OFF).sort());
  });

  it("says what ended a yes only when the state is off", () => {
    const ended_by = { action: "disarm", reason: "LATCH", ts: SINCE };
    for (const state of ["on", "suspended", "not_known"]) expect(head(viewOf(state, { ended_by })).sentence, state).not.toContain("disarmed");
    expect(head(viewOf("off", { ended_by }, { granted: false }), "late")).toMatchObject({ word: "Off, but late", tone: "warn" });
  });

  it("says each other not-known path as not known, with its own cause, and never as off", () => {
    expect(head(standingView({})).sentence).toBe("Not known: the api's answer does not say. Do not count on it being off.");
    expect(head(viewOf("on", {}, { granted: false })).sentence).toBe("Not known: the api's answer disagrees with itself. Do not count on it being off.");
    expect(head(READ_FAILED).sentence).toBe("Not known: the state could not be read. Do not count on it being off.");
    for (const v of [standingView({}), viewOf("not_known"), viewOf("armed"), viewOf("on", {}, { granted: false }), READ_FAILED]) {
      expect(head(v)).toMatchObject({ word: "Not known", tone: "warn", unknown: true });
      expect(head(v).sentence).toMatch(/^Not known: .* (Do not count on it being off|The desk may still arm itself\. To be sure it does not, switch it off here)\.$/);
    }
  });

  it("is green only for on with figures that match, read from a current answer", () => {
    expect(head(viewOf("on"))).toMatchObject({ word: "On", tone: "good", unknown: false });
    // Every other combination, each state and each answer about the figures, at each age: never green.
    const states: [unknown, Record<string, unknown>][] = [["on", {}], ["off", { granted: false }], ["suspended", {}], ["not_known", {}], ["armed", {}], ["on", { granted: false }]];
    for (const [state, autoOver] of states) {
      for (const match of [true, false, null]) {
        for (const age of ["current", "late", "unknown"] as const) {
          if (state === "on" && autoOver.granted === undefined && match === true && age === "current") continue;
          const h = head(viewOf(state, {}, { ...autoOver, figures_match: match }), age);
          expect(h.tone, `${String(state)} ${String(match)} ${age}`).not.toBe("good");
        }
      }
    }
    for (const age of ["current", "late", "unknown"] as const) expect(head(READ_FAILED, age).tone).not.toBe("good");
  });

  it("says on with figures that do not match, or are not checked, as that, never as a plain on", () => {
    expect(head(viewOf("on", {}, { figures_match: false }))).toEqual({ word: "Limits differ", tone: "warn", unknown: false, sentence: LIMITS_DIFFER_WORDS });
    expect(head(viewOf("on", {}, { figures_match: null }))).toMatchObject({ word: "On, limits not checked", tone: "warn", unknown: true });
  });

  it("says an old answer as late, and one with no usable time as of an age not known", () => {
    expect(head(viewOf("on"), "late")).toMatchObject({ word: "On, but late", tone: "warn" });
    expect(head(viewOf("on"), "unknown")).toMatchObject({ word: "On, age unknown", tone: "warn", unknown: true });
    expect(head(viewOf("off", {}, { granted: false }), "late")).toMatchObject({ word: "Off, but late", tone: "warn" });
    expect(head(viewOf("suspended"), "late")).toMatchObject({ word: "Suspended, but late" });
    expect(head(viewOf("off", {}, { granted: false }))).toMatchObject({ word: "Off", tone: "neutral" });
    expect(head(viewOf("suspended"))).toMatchObject({ word: "Suspended", tone: "bad" });
  });

  it("says a suspension with no time or no reason without guessing either", () => {
    expect(head(viewOf("suspended")).sentence).toBe("Suspended since a time that was not reported because no reason was reported. It stays suspended until the cause is fixed and you switch it on again.");
    expect(head(viewOf("suspended", { since: "yesterday", reason_code: "KILL" })).sentence).toContain("since a time that was not reported because a kill was set.");
  });

  it("writes a time in Sydney and in New York, and no time it cannot read", () => {
    expect(bothTimes(SINCE)).toBe("Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York)");
    // Winter in Sydney, summer in New York: each zone keeps its own clock change.
    expect(bothTimes("2026-07-01T13:30:00Z")).toBe("Wed, Jul 1, 23:30 Sydney (Wed, Jul 1, 09:30 New York)");
    for (const v of [null, "", "garbage 2026", "2026-12-01", "2026-12-01T14:49:00", 5 as unknown as string]) expect(bothTimes(v)).toBeNull();
  });
});

describe("reason codes in plain words", () => {
  const disarmReasons = (JSON.parse(readFileSync(new URL("../../contracts/control.schema.json", import.meta.url), "utf8")) as { $defs: { disarm: { properties: { reason_code: { enum: string[] } } } } }).$defs.disarm.properties.reason_code.enum;

  it("has words for every disarm reason of the control contract", () => {
    expect(disarmReasons.length).toBeGreaterThan(5);
    for (const code of disarmReasons) {
      expect(REASON_WORDS[code], code).toBeTypeOf("string");
      expect(reasonWords(code)).not.toContain("not in the list yet");
    }
  });

  it("has words for the standing latches, a kill and a restart", () => {
    for (const code of ["LATCH_ENGINE_SILENT", "LATCH_EXIT_NOT_FLAT", "LATCH_SELL_REFUSED", "LATCH_HELD_PAST_CLOSE", "LATCH_BLIND_EXITS", "KILL", "AUTO_RESTART"]) {
      expect(reasonWords(code), code).not.toContain("not in the list yet");
      expect(reasonWords(code)).not.toContain(code);
    }
  });

  it("says a code it does not know by its name, and never as a known reason", () => {
    expect(reasonWords("SOMETHING_NEW")).toBe("code SOMETHING_NEW: not in the list yet");
    expect(reasonWords("LATCH_NOT_YET_NAMED")).toBe("code LATCH_NOT_YET_NAMED: not in the list yet");
    // A name that sits on every object is not a known reason.
    for (const code of ["constructor", "toString", "__proto__", "CONSTRUCTOR"]) expect(reasonWords(code)).toMatch(/not in the list yet|could not be read/);
  });

  it("prints no text that is not a code", () => {
    expect(reasonWords(null)).toBe("no reason was reported");
    for (const v of ["", "lower_case", "<b>x</b>", "A B", "x".repeat(80), "913527", 7 as unknown as string]) expect(reasonWords(v), String(v)).toBe("the reason code could not be read");
    expect(viewOf("suspended", { reason_code: "<script>" }).reasonCode).toBeNull();
  });
});

describe("the limits it covers", () => {
  it("says whether they match the server: yes, no, not checked yet or not known", () => {
    expect(matchWords(viewOf("on"))).toMatchObject({ word: "yes", tone: "good" });
    expect(matchWords(viewOf("on", {}, { figures_match: null }))).toMatchObject({ word: "not checked yet", tone: "warn" });
    // Limits from before this yes: neither a match nor a difference, and it is said why.
    for (const match of [true, false]) {
      const old = viewOf("on", {}, { figures_match: match, figures_checked_at: "2026-11-27T14:48:00Z" });
      expect(matchWords(old)).toEqual({ word: "not checked yet", tone: "warn", detail: "The server's last check was before you gave this yes." });
      expect(switchHead(old, "current")).toMatchObject({ word: "On, limits not checked", tone: "warn" });
    }
    // Not said, or said in a way that does not fit, is not the same as not checked.
    for (const v of [undefined, "true", 0]) expect(matchWords(viewOf("on", {}, { figures_match: v })), String(v)).toMatchObject({ word: "not known", tone: "warn" });
    const no = matchWords(viewOf("on", {}, { figures_match: false }));
    expect(no).toMatchObject({ word: "no", tone: "bad" });
    expect(no.detail).toBe("Your yes was given for other limits than the server holds now. If a fault stopped the desk, its cause must be fixed first. Then it must be given again.");
    expect(matchWords(READ_FAILED)).toMatchObject({ word: "not known" });
  });
});

describe("giving the standing yes", () => {
  const filled = { ...EMPTY_GRANT, account: "paper-main", budgets: { options_clone: "70", gap_hunter: "" }, trade: "5", day: "15", week: "40", positions: "2", gross: "90", code: CODE };

  it("starts with no account, no figure and no code", () => {
    expect(EMPTY_GRANT).toEqual({ account: "", budgets: {}, trade: "", day: "", week: "", positions: "", gross: "", code: "" });
    expect(grantProblems(grantFigures(EMPTY_GRANT, ["options_clone"]), "")).not.toEqual([]);
  });

  it("sends the account, the environment the dialog showed and the six figures, and no code in the body", () => {
    const figures = grantFigures(filled, ["gap_hunter", "options_clone"]);
    expect(figures).toEqual(FIGURES);
    expect(grantProblems(figures, "paper-main")).toEqual([]);
    const body = grantBody("paper-main", "paper", figures);
    expect(body).toEqual({ account_ref: "paper-main", env: "paper", ...FIGURES });
    expect(JSON.stringify(body)).not.toContain(CODE);
  });

  it("carries the code in the step-up header only", () => {
    const h = grantHeaders(` ${CODE} `);
    expect(h).toEqual({ "content-type": "application/json", "x-qd-console": "1", "x-qd-step-up": CODE });
  });

  it("takes a figure as plain digits with at most two decimals, so that none can be read in two ways", () => {
    const of = (t: string) => grantFigures({ ...filled, budgets: { options_clone: t }, trade: t, day: t, week: t, gross: t }, ["options_clone"]);
    const all = (t: string) => { const f = of(t); return [f.budgets[0]!.usd, f.per_trade_max_loss_usd, f.per_day_max_loss_usd, f.per_week_max_loss_usd, f.max_gross_usd]; };
    for (const [t, n] of [["5", 5], ["4.99", 4.99], ["70.5", 70.5], [" 5 ", 5], ["100000", 100000]] as const) expect(all(t), t).toEqual([n, n, n, n, n]);
    for (const t of ["4.999", "70.005", "5.", ".5", "1e3", "0x10", "1,000", "$5", "-5", "+5", "5 0", "Infinity", "٥", "1234567890"]) {
      for (const n of all(t)) expect(n, t).toBeNaN();
      expect(grantProblems(of(t), "paper-main").join(" "), t).toMatch(/digits only, with at most two decimals/);
    }
    for (const t of ["2.5", "2.0", "1e1", "0x2", "-1"]) expect(grantFigures({ ...filled, positions: t }, ["options_clone"]).max_positions, t).toBeNaN();
  });

  it("says what is missing before the code is asked for", () => {
    const none = grantProblems(grantFigures({ ...filled, day: "", positions: "0" }, ["options_clone"]), "paper-main");
    expect(none.join(" ")).toContain("per day");
    expect(none.join(" ")).toContain("at least 1");
    // Nothing about how long it lasts: a standing yes has no hours.
    expect(grantProblems(grantFigures(filled, ["options_clone"]), "paper-main").join(" ")).not.toMatch(/hours/);
    expect(grantProblems(grantFigures(filled, ["options_clone"]), "")).toContain("Pick an account.");
  });

  it("empties the code and the account after an attempt, sent or not", () => {
    const after = afterAttempt(filled);
    expect(after.code).toBe("");
    expect(after.account).toBe("");
    expect(JSON.stringify(after)).not.toContain(CODE);
  });
});

describe("withdrawing it", () => {
  it("needs no code and nothing that was read", () => {
    expect(revokeHeaders()).toEqual({ "content-type": "application/json", "x-qd-console": "1" });
    expect(revokeBody([])).toEqual({});
  });
  it("names the account when exactly one is listed, and picks none among several", () => {
    expect(revokeBody(["paper-main"])).toEqual({ account_ref: "paper-main" });
    expect(revokeBody(["paper-main", "paper-second"])).toEqual({});
  });
  it("names the one the owner picked among several, and none when none is known", () => {
    expect(revokeBody(["paper-main", "paper-second"], "paper-second")).toEqual({ account_ref: "paper-second" });
    expect(revokeBody(["paper-main", "paper-second"], "paper-third")).toEqual({});
    // With no account known none is sent, whatever was picked before the list went: the api then ends every standing yes.
    for (const v of ["", "paper-main", "pm-12345678", "<b>"]) expect(revokeBody([], v), v).toEqual({});
    // The one that is listed is the one, whatever was typed before the list came.
    expect(revokeBody(["paper-main"], "paper-second")).toEqual({ account_ref: "paper-main" });
  });
  it("names only an account the control state lists, now or when it was last read; with none it names none, which ends every yes", () => {
    expect(withdrawNames(["paper-main"], ["paper-old"])).toEqual(["paper-main"]);
    expect(withdrawNames([], ["paper-main"])).toEqual(["paper-main"]);
    expect(revokeBody(withdrawNames([], []))).toEqual({});
  });
});

describe("the api's answer in plain words", () => {
  const ok = { record: { type: "standing_grant" }, audit: { seq: 12, hash: "00" } };

  it("says accepted, with the audit entry", () => {
    expect(standingOutcome("standing_grant", 200, ok)).toEqual({ tone: "good", headline: "Accepted and audited", detail: "The api took your standing yes and recorded it in the audit log as entry 12. The state on this page is read again now: it says what is so." });
    expect(standingOutcome("standing_revoke", 200, ok)).toEqual({ tone: "good", headline: "Accepted and audited", detail: "The api took the withdrawal and recorded it in the audit log as entry 12. It ends later nights only: if the desk is armed now, it can still trade tonight, until that arming ends. Stop, or Disarm on the Live page, ends tonight. The state on this page is read again now: it says what is so." });
    expect(standingOutcome("standing_grant", 200, { record: {}, audit: null })).toMatchObject({ tone: "warn", headline: "Accepted, not audited" });
  });

  it("a withdrawal that took effect says that it ends later nights only, and what ends tonight; no other answer does", () => {
    const LATER = /ends later nights only: if the desk is armed now, it can still trade tonight.*Stop, or Disarm on the Live page, ends tonight/;
    for (const body of [ok, { ...ok, was_granted: false }, { record: {}, audit: null }]) expect(standingOutcome("standing_revoke", 200, body).detail).toMatch(LATER);
    expect(standingOutcome("standing_revoke", 500, { error: "EFFECT_APPLIED" }).detail).toMatch(LATER);
    for (const [action, status, body] of [["standing_grant", 200, ok], ["standing_grant", 500, { error: "EFFECT_APPLIED" }], ["standing_revoke", 422, { error: "INVALID" }], ["standing_revoke", 502, {}]] as const) expect(standingOutcome(action, status, body).detail).not.toMatch(/later nights/);
  });

  it("says when there was nothing to withdraw, only in the api's own word", () => {
    expect(standingOutcome("standing_revoke", 200, { ...ok, was_granted: false })).toMatchObject({ tone: "good", detail: expect.stringContaining("No standing yes was in force.") });
    for (const was_granted of [true, null, undefined, "false", 0]) expect(standingOutcome("standing_revoke", 200, { ...ok, was_granted }).detail).not.toContain("No standing yes was in force.");
    expect(standingOutcome("standing_grant", 200, { ...ok, was_granted: false }).detail).not.toContain("No standing yes was in force.");
  });

  it("says a withdrawal the api could not read as that alone, and never that an account was missing", () => {
    const o = standingOutcome("standing_revoke", 422, { error: "INVALID", codes: ["INVALID"] });
    expect(o).toMatchObject({ tone: "bad", headline: "Refused" });
    expect(o.detail).toBe("Nothing changed. Why: the api could not read the request (INVALID).");
  });

  it("has words for each limit above the api's ceiling, and for a code that is locked", () => {
    for (const code of ["BUDGET_ABOVE_CEILING", "TOTAL_BUDGET_ABOVE_CEILING", "PER_TRADE_LOSS_ABOVE_CEILING", "PER_DAY_LOSS_ABOVE_CEILING", "PER_WEEK_LOSS_ABOVE_CEILING", "GROSS_ABOVE_CEILING", "POSITIONS_ABOVE_CEILING", "UNKNOWN_ENGINE", "DUPLICATE_ENGINE"]) {
      expect(standingOutcome("standing_grant", 422, { error: "GRANT_REFUSED", codes: [code] }).detail, code).not.toContain("not in the list yet");
    }
    expect(standingOutcome("standing_grant", 429, { error: "STEP_UP_LOCKED" })).toMatchObject({ headline: "Refused", detail: expect.stringContaining("too many wrong one-time codes") });
  });

  it("says a refused grant as refused, with the reason in words", () => {
    const wrong = standingOutcome("standing_grant", 403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] });
    expect(wrong).toEqual({ tone: "bad", headline: "Refused", detail: "Nothing changed. Why: the one-time code was not right (STEP_UP_INVALID)." });
    const two = standingOutcome("standing_grant", 422, { error: "GRANT_REFUSED", codes: ["GRANT_REFUSED", "KILL_IN_FORCE", "ARM_ZERO_LIMIT"] });
    expect(two.headline).toBe("Refused");
    expect(two.detail).toContain("a kill is on");
    expect(two.detail).toContain("(KILL_IN_FORCE)");
    expect(two.detail).toContain("(ARM_ZERO_LIMIT)");
    expect(standingOutcome("standing_grant", 422, { error: "GRANT_REFUSED", codes: ["SOMETHING_NEW"] }).detail).toBe("Nothing changed. Why: code SOMETHING_NEW: not in the list yet.");
    expect(standingOutcome("standing_grant", 404, { error: "NOT_FOUND", codes: ["NOT_FOUND"] }).detail).toContain("does not have this control yet");
    expect(standingOutcome("standing_grant", 404, null)).toMatchObject({ tone: "bad", headline: "Refused" });
  });

  it("never says accepted for an answer that is not the api's own, and never refused for one that may have landed", () => {
    for (const body of [null, {}, "ok", { record: null }, []]) expect(standingOutcome("standing_grant", 200, body), JSON.stringify(body)).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
    for (const status of [500, 503, 520, 524]) expect(standingOutcome("standing_revoke", status, { error: "INTERNAL" })).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
    expect(standingOutcome("standing_revoke", 504, { error: "API_NO_ANSWER", codes: ["API_NO_ANSWER"] })).toMatchObject({ tone: "bad", headline: "Not confirmed" });
    expect(standingOutcome("standing_revoke", 502, { error: "API_UNREACHABLE" })).toMatchObject({ tone: "bad", headline: "Not confirmed" });
    expect(standingOutcome("standing_grant", 503, { error: "EFFECT_APPLIED", codes: ["EFFECT_APPLIED"] })).toMatchObject({ tone: "warn", headline: "Took effect, not audited" });
  });

  it("prints no text of the answer that is not a code, so a one-time code sent back is never shown", () => {
    for (const body of [{ error: CODE, codes: [CODE] }, { error: "STEP_UP_REFUSED", codes: [`STEP_UP_INVALID ${CODE}`, CODE] }, { error: `bad code ${CODE}` }, { detail: `x-qd-step-up: ${CODE}` }]) {
      for (const status of [200, 403, 422, 500]) {
        const o = standingOutcome("standing_grant", status, body);
        expect(`${o.headline} ${o.detail}`, JSON.stringify(body)).not.toContain(CODE);
      }
    }
  });
});

describe("every code the api can answer with", () => {
  // Read from the api's own code at 86fe84b (standing.py, control.py, security.py, cfaccess.py, errors.py, app.py, and core's ArmingError
  // codes), with the status it sends; and from the console's own route (control.ts). One without words here fails below.
  const REFUSED: Record<string, [number, string[]][]> = {
    standing_grant: [
      [422, ["UNKNOWN_ACCOUNT_REF", "ENV_MISMATCH", "UNKNOWN_ENGINE", "DUPLICATE_ENGINE", "BUDGET_ABOVE_CEILING", "TOTAL_BUDGET_ABOVE_CEILING", "PER_TRADE_LOSS_ABOVE_CEILING", "PER_DAY_LOSS_ABOVE_CEILING", "PER_WEEK_LOSS_ABOVE_CEILING", "GROSS_ABOVE_CEILING", "POSITIONS_ABOVE_CEILING", "ARM_ZERO_LIMIT", "AUTO_NOT_PAPER", "KILL_IN_FORCE", "ARM_TOO_LONG", "ARM_INVALID", "STOP_SINCE_REQUEST", "GRANT_REFUSED", "INVALID"]],
      [403, ["STEP_UP_MISSING", "STEP_UP_INVALID", "STEP_UP_REUSED", "STEP_UP_REFUSED"]],
      [429, ["STEP_UP_LOCKED"]],
    ],
    standing_revoke: [[422, ["UNKNOWN_ACCOUNT_REF", "INVALID"]]],
  };
  const ANY: [number, string[]][] = [[401, ["UNAUTHORIZED", "NO_ACCESS_TOKEN"]], [403, ["NOT_OWNER", "MACHINE_KEY_REFUSED", "BAD_ORIGIN", "BAD_REQUEST"]], [404, ["NOT_FOUND"]], [413, ["TOO_LARGE"]], [415, ["BAD_CONTENT_TYPE"]]];
  const BROKE: Record<string, string[]> = { standing_grant: ["STEP_UP_UNAVAILABLE", "AUDIT_UNAVAILABLE", "ACCESS_JWKS_UNAVAILABLE", "NOT_CONFIGURED", "INTERNAL"], standing_revoke: ["AUDIT_UNAVAILABLE", "ACCESS_JWKS_UNAVAILABLE", "NOT_CONFIGURED", "INTERNAL"] };
  for (const action of ["standing_grant", "standing_revoke"] as const) {
    it(`has words for each refusal of ${action}`, () => {
      for (const [status, codes] of [...REFUSED[action]!, ...ANY]) for (const code of codes) {
        const o = standingOutcome(action, status, { error: code, codes: [code] });
        expect(o, code).toMatchObject({ tone: "bad", headline: "Refused" });
        expect(o.detail, code).toMatch(/^Nothing changed\. Why: /);
        expect(o.detail, code).toContain(`(${code})`);
        expect(o.detail, code).not.toContain("not in the list yet");
      }
    });
    it(`says why when the api broke on ${action}, and never that nothing changed`, () => {
      for (const code of BROKE[action]!) {
        const o = standingOutcome(action, code === "INTERNAL" ? 500 : 503, { error: code, codes: [code] });
        expect(o, code).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
        expect(o.detail, code).toContain(`(${code})`);
        expect(o.detail, code).not.toMatch(/not in the list yet|Nothing changed/);
        expect(o.detail, code).toContain("may have taken effect");
      }
    });
  }
});

describe("a yes refused for a stop", () => {
  const why = (code: string) => standingOutcome("standing_grant", 422, { error: "GRANT_REFUSED", codes: [code] }).detail;
  it("one that a stop overtook says what can have come in, and that a cause is fixed first", () => {
    // `control.stopped_since`: a stop, a withdrawal, a kill set or cleared, or a kill folder that could not be read.
    expect(why("STOP_SINCE_REQUEST")).toBe("Nothing changed. Why: a stop, a withdrawal or a change of the kill files came in while this was on its way, or those files could not be read, so no yes was given; if a fault stopped the desk, its cause must be fixed first (STOP_SINCE_REQUEST).");
  });
  it("one refused for a kill says that the files may not have been read, and that the cause is fixed first", () => {
    expect(why("KILL_IN_FORCE")).toBe("Nothing changed. Why: a kill is on, or the kill files could not be read; the cause must be fixed and the kill cleared first (KILL_IN_FORCE).");
  });
});

describe("sending", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const figures = FIGURES;
  const LOGS = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const watchLogs = () => LOGS.map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
  const stdout = () => vi.spyOn(process.stdout, "write").mockImplementation(() => true);

  it("posts a grant to the console's own control route: the code in the header, never in the address, the body or a log", async () => {
    const logs = watchLogs();
    const out = stdout();
    const seen: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ record: { type: "standing_grant" }, audit: { seq: 3, hash: "00" } }), { status: 200 });
    });
    const o = await postStanding("standing_grant", grantHeaders(CODE), grantBody("paper-main", "paper", figures));
    expect(o).toMatchObject({ tone: "good", headline: "Accepted and audited" });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("/api/control/standing_grant");
    expect(seen[0]!.init.method).toBe("POST");
    expect(seen[0]!.init.redirect).toBe("error");
    expect(String(seen[0]!.init.body)).not.toContain(CODE);
    expect((seen[0]!.init.headers as Record<string, string>)["x-qd-step-up"]).toBe(CODE);
    expect(`${o.headline} ${o.detail}`).not.toContain(CODE);
    for (const spy of [...logs, out]) for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(CODE);
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
  });

  it("logs nothing when the grant is refused, breaks or gets no answer", async () => {
    const logs = watchLogs();
    const out = stdout();
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] }), { status: 403 }));
    expect(await postStanding("standing_grant", grantHeaders(CODE), grantBody("paper-main", "paper", figures))).toMatchObject({ headline: "Refused" });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError(`failed to fetch with ${CODE}`);
    });
    const broke = await postStanding("standing_grant", grantHeaders(CODE), grantBody("paper-main", "paper", figures));
    expect(broke).toMatchObject({ tone: "bad", headline: "Not sent or not confirmed" });
    expect(broke.detail).not.toContain(CODE);
    vi.stubGlobal("fetch", (_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    expect(await postStanding("standing_grant", grantHeaders(CODE), grantBody("paper-main", "paper", figures), 20)).toMatchObject({ tone: "warn", headline: "Outcome unknown" });
    for (const spy of [...logs, out]) for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(CODE);
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
  });

  it("posts a withdrawal with no code and an empty body when nothing was read, and it outlives its page", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ record: { type: "standing_revoke" }, audit: { seq: 4, hash: "00" } }), { status: 200 });
    });
    expect(await postStanding("standing_revoke", revokeHeaders(), revokeBody([]))).toMatchObject({ tone: "good", headline: "Accepted and audited" });
    expect(seen[0]!.url).toBe("/api/control/standing_revoke");
    expect(seen[0]!.init.body).toBe("{}");
    expect(seen[0]!.init.keepalive).toBe(true);
    expect(Object.keys(seen[0]!.init.headers as Record<string, string>)).not.toContain("x-qd-step-up");
  });

  it("is not sent at all while the browser says it has no network", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await postStanding("standing_revoke", revokeHeaders(), revokeBody([]))).toMatchObject({ headline: "Not sent" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("calls on their way", () => {
  const done = { tone: "good" as const, headline: "Accepted and audited", detail: "x" };

  it("starts with none", () => {
    expect(NO_CALLS).toEqual({ standing_grant: { sending: false, outcome: null, crossed: false }, standing_revoke: { sending: false, outcome: null, crossed: false } });
  });

  it("never holds a withdrawal back for a grant, and never sends the same call twice at once", () => {
    const granting = beginStanding(NO_CALLS, "standing_grant")!;
    expect(granting.standing_grant.sending).toBe(true);
    expect(beginStanding(granting, "standing_grant")).toBeNull();
    const both = beginStanding(granting, "standing_revoke")!;
    expect(both.standing_revoke.sending).toBe(true);
    expect(beginStanding(both, "standing_revoke")).toBeNull();
  });

  it("does not send a grant while a withdrawal is on its way", () => {
    const revoking = beginStanding(NO_CALLS, "standing_revoke")!;
    expect(beginStanding(revoking, "standing_grant")).toBeNull();
    expect(beginStanding(endStanding(revoking, "standing_revoke", done), "standing_grant")).not.toBeNull();
  });

  it("marks a withdrawal sent while a grant was on its way: which the api took second is not known", () => {
    const both = beginStanding(beginStanding(NO_CALLS, "standing_grant")!, "standing_revoke")!;
    expect(both.standing_revoke.crossed).toBe(true);
    const after = endStanding(endStanding(both, "standing_grant", done), "standing_revoke", done);
    expect(after.standing_revoke).toEqual({ sending: false, outcome: done, crossed: true });
    expect(after.standing_grant).toEqual({ sending: false, outcome: done, crossed: false });
    // The next withdrawal starts clean.
    expect(beginStanding(after, "standing_revoke")!.standing_revoke).toEqual({ sending: true, outcome: null, crossed: false });
  });

  it("puts an answer on the line of its own call and leaves the other", () => {
    const granted = endStanding(beginStanding(NO_CALLS, "standing_grant")!, "standing_grant", done);
    const revoking = beginStanding(granted, "standing_revoke")!;
    expect(revoking.standing_grant.outcome).toEqual(done);
    expect(endStanding(NO_CALLS, "standing_grant", done)).toEqual(NO_CALLS);
  });
});

/** `kill` as the api gives it while the kill folder cannot be read: each reading counts as a kill, and is unreadable. */
const FOLDER_GONE = { root: { state: 1, unreadable: true }, engines: { gap_hunter: { state: 1, unreadable: true, source: "root" }, options_clone: { state: 1, unreadable: true, source: "root" } } };

describe("off while the kill files cannot be read", () => {
  // The api holds a yes for not standing while it cannot read the kill folder's time (standing_yes.py `_folder_unchanged`).
  // It writes no row for that, so it names nothing that ended the yes, and the yes stands again once the folder is read.
  const off = (kill: unknown, ended_by: unknown = null) => standingView({ kill, auto: autoAnswer({}, { state: "off", ended_by }) });
  const oneEngine = { ...KILLS_READ, engines: { ...KILLS_READ.engines, options_clone: { state: 1, unreadable: true, source: "engine" } } };
  it("is not known when no row ended the yes, whichever file it is, and says why", () => {
    for (const kill of [FOLDER_GONE, oneEngine, { ...KILLS_READ, root: { state: 1, unreadable: true } }]) {
      expect(off(kill), JSON.stringify(kill)).toMatchObject({ state: "not_known", why: "kill_unread", granted: null });
      expect(switchHead(off(kill), "current")).toMatchObject({ word: "Not known", tone: "warn", unknown: true, sentence: "Not known: the kill files could not be read, so a yes you gave may still stand. Do not count on it being off." });
      for (const age of ["current", "late", "unknown"] as const) expect(armingOf(off(kill), age)).toBe("not_known");
    }
  });
  it("is not known when the answer does not show that every kill file was read", () => {
    for (const kill of [undefined, null, "clear", [], {}, { root: KILLS_READ.root }, { engines: KILLS_READ.engines }, { ...KILLS_READ, root: { state: null } }, { ...KILLS_READ, engines: { gap_hunter: null } }, { ...KILLS_READ, engines: [] }]) expect(off(kill), JSON.stringify(kill)).toMatchObject({ state: "not_known", why: "kill_unread" });
  });
  it("stays off when a row ended the yes: no reading of a file brings that one back", () => {
    for (const kill of [FOLDER_GONE, undefined]) expect(off(kill, { action: "disarm", reason: "LATCH", ts: SINCE })).toMatchObject({ state: "off", granted: false });
    // An end that does not say what it was is no proof that there was one.
    expect(off(FOLDER_GONE, {}).state).toBe("not_known");
  });
  it("stays off when the files were read, also with a kill on: never given, withdrawn, or ended by a kill on the server", () => {
    for (const kill of [KILLS_READ, { ...KILLS_READ, root: { state: 3, unreadable: false } }]) expect(off(kill)).toMatchObject({ state: "off", why: null, granted: false });
  });
  it("leaves every other state as the api says it", () => {
    for (const [state, want] of [["on", "on"], ["suspended", "suspended"], ["not_known", "not_known"]] as const) expect(standingView({ kill: FOLDER_GONE, auto: autoAnswer({ granted: true }, { state }) })).toMatchObject({ state: want, granted: true });
  });
});

describe("an answer that disagrees with itself", () => {
  it("off, with the yes said to be in force, is not known: it is never trusted as off", () => {
    expect(standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: true }, { state: "off" }) })).toMatchObject({ state: "not_known", why: "disagrees" });
    expect(standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: false }, { state: "off" }) }).state).toBe("off");
  });
  it("off is off only with the api's own word that no yes stands: that word missing, or malformed, is not known", () => {
    for (const granted of [null, undefined, "false", 0, "true"]) expect(standingView({ kill: KILLS_READ, auto: autoAnswer({ granted }, { state: "off" }) }), String(granted)).toMatchObject({ state: "not_known", why: "not_said" });
  });
});

describe("no words of the state say or imply off, unless the api says that no yes stands", () => {
  const AGES = ["current", "late", "unknown"] as const;
  const told = (v: ReturnType<typeof standingView>) => AGES.map((a) => switchHead(v, a)).map((h) => `${h.word}. ${h.sentence}`);
  it("every state, every flag beside it, every age, and every answer that cannot be read", () => {
    let seen = 0;
    for (const state of ["on", "off", "suspended", "not_known", "ON", null])
      for (const granted of [true, false, null, undefined])
        for (const [reason_code, kill] of [[null, KILLS_READ], ["LATCH", KILLS_READ], ["not a code", KILLS_READ], [null, FOLDER_GONE], ["LATCH", undefined]] as const) {
          const v = standingView({ kill, auto: autoAnswer({ granted }, { state, reason_code }) });
          for (const words of told(v)) {
            seen += 1;
            if (state === "off" && granted === false && kill === KILLS_READ) expect(words).toMatch(/^Off/);
            else expect(words.replace("Do not count on it being off.", "").replace("To be sure it does not, switch it off here.", ""), words).not.toMatch(/\boff\b/i);
          }
        }
    expect(seen).toBe(6 * 4 * 5 * 3);
    for (const v of [standingView({}), standingView(null), READ_FAILED]) for (const words of told(v)) expect(words).toMatch(/Do not count on it being off\.$/);
  });
  it("a missing report beside a yes in force says that the desk may still arm itself, and only then that the yes stands", () => {
    const of = (granted: unknown) => switchHead(standingView({ kill: KILLS_READ, auto: autoAnswer({ granted }, { state: "not_known" }) }), "current").sentence;
    expect(of(true)).toBe("Not known: your yes stands, but the order service has not reported. The desk may still arm itself. To be sure it does not, switch it off here.");
    for (const granted of [false, null]) expect(of(granted)).toBe("Not known: the order service has not reported. Do not count on it being off.");
  });
});

describe("a yes given for other limits than the server holds now", () => {
  const differs = (state: string) => standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: true, granted_at: "2026-11-30T03:00:00Z", figures_match: false }, { state, reported_at: "2026-12-01T14:59:30Z" }) });
  it("says that it does not count, and neither on nor off on the badge, at any age and with the report missing too", () => {
    expect(LIMITS_DIFFER_WORDS).toBe("Your yes was given for other limits than the server holds now, so it does not count as it stands. If a fault stopped the desk, its cause must be fixed first. Then give it again. Until then do not count on it being off.");
    for (const state of ["on", "not_known"])
      for (const age of ["current", "late", "unknown"] as const) {
        const h = switchHead(differs(state), age);
        expect(h.word, `${state} ${age}`).toMatch(/^Limits differ/);
        expect(h.word).not.toMatch(/\bon\b|\boff\b/i);
        expect(h.tone).toBe("warn");
        expect(h.sentence.toLowerCase()).toContain(LIMITS_DIFFER_WORDS.toLowerCase());
        expect(h.sentence).not.toMatch(/arming is on/);
      }
    // A suspension is the graver of the two, and is what the badge says.
    expect(switchHead(differs("suspended"), "current").word).toBe("Suspended");
  });
});

describe("one reading of the state for both pages", () => {
  const of = (state: unknown, over: Record<string, unknown> = {}, age: "current" | "late" | "unknown" = "current") => armingOf(standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: true, granted_at: "2026-11-30T03:00:00Z", ...over }, { state, reported_at: "2026-12-01T14:59:30Z" }) }), age);
  it("names what each answer comes to", () => {
    expect(of("on")).toBe("on");
    expect(of("on", { figures_match: false })).toBe("limits_differ");
    expect(of("off", { granted: false })).toBe("off");
    expect(of("suspended")).toBe("suspended");
    expect(of("suspended", { figures_match: false })).toBe("suspended");
    expect(of("not_known")).toBe("unreported");
    expect(of("not_known", { figures_match: false })).toBe("limits_differ");
    for (const [state, over] of [["not_known", { granted: false }], ["on", { granted: false }], ["off", {}], ["off", { granted: null }], ["ON", {}], [null, {}]] as const) expect(of(state, over), `${String(state)} ${JSON.stringify(over)}`).toBe("not_known");
    expect(armingOf(READ_FAILED, "current")).toBe("not_known");
  });
  it("an answer that is late, or of no known age, says what it said and that it may not hold", () => {
    for (const age of ["late", "unknown"] as const) {
      for (const [state, over] of [["on", {}], ["off", { granted: false }], ["suspended", {}], ["not_known", {}]] as const) expect(of(state, over, age)).toBe("late");
      expect(of("off", {}, age)).toBe("not_known");
    }
    const off = standingView({ kill: KILLS_READ, auto: autoAnswer({ granted: false }, { state: "off" }) });
    expect(switchHead(off, "late").sentence).toBe("When last read: automatic arming is off.");
    expect(switchHead(off, "unknown").sentence).toBe("By an answer of no known age: automatic arming is off.");
  });
});

// A yes is the api's word; whether it counts is the order service's. Both times here are the api's own clock: when the
// yes was given, and when the last report of the order service came in.
describe("a yes the order service has not answered", () => {
  const YES = "2026-12-01T14:55:00Z";
  const after = (s: number) => new Date(Date.parse(YES) + s * 1000).toISOString();
  const SUSPENDED = { reason_code: "KILL", since: SINCE };
  /** An answer whose yes was given at `YES`, with the server's check of its limits a minute after it. */
  const yes = (state: unknown, reported_at: unknown, swOver: Record<string, unknown> = {}, autoOver: Record<string, unknown> = {}) => viewOf(state, { reported_at, ...swOver }, { granted_at: YES, figures_checked_at: after(60), ...autoOver });
  /** No report is known to be later than the yes: none, one that cannot be read, one of the same instant, an older one. */
  const NOT_SINCE: unknown[] = [null, undefined, "yesterday", 5, after(0), after(-1), after(-170)];
  const WAITING = "Your yes is in, but the order service has not answered it yet: it has sent no report since.";
  const AGAIN = "Look again in a few minutes. Do not count on it being off.";
  const ON = `${WAITING} Whether automatic arming is on is not known. ${AGAIN}`;
  const WAS_SUSPENDED = `${WAITING} Its last one said suspended since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because a kill was set. ${AGAIN}`;
  const STILL =
    "Suspended since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because a kill was set. The order service has reported since your yes and still says so: it may not have counted the yes yet, the yes may have come too soon after the stop, or something new has suspended it since. Look again in a few minutes. If it still says suspended 4 minutes after your yes, look at the cause: once it is fixed, give the yes again. Meanwhile do not count on it being off.";
  const SETTLED = "Suspended since Wed, Dec 2, 01:49 Sydney (Tue, Dec 1, 09:49 New York) because a kill was set. It stays suspended until the cause is fixed and you switch it on again.";

  it("on from a report that is not later than the yes is never said as on: the yes is in, and it is to be looked at again", () => {
    for (const reported_at of NOT_SINCE) {
      const v = yes("on", reported_at);
      expect(readOf(v), String(reported_at)).toBe("unanswered");
      expect(switchHead(v, "current"), String(reported_at)).toEqual({ word: "Yes in, not answered yet", tone: "warn", unknown: true, sentence: ON });
    }
  });

  it("suspended from such a report is not said as a suspension this yes has to lift again: what the last report said, and to look again", () => {
    for (const reported_at of NOT_SINCE) {
      const v = yes("suspended", reported_at, SUSPENDED);
      expect(readOf(v), String(reported_at)).toBe("unanswered");
      expect(switchHead(v, "current"), String(reported_at)).toEqual({ word: "Yes in, not answered yet", tone: "warn", unknown: true, sentence: WAS_SUSPENDED });
    }
    expect(switchHead(yes("suspended", after(-1)), "current").sentence).toBe(`${WAITING} Its last one said suspended since a time that was not reported because no reason was reported. ${AGAIN}`);
  });

  it("neither reads as on, as off or as settled, whatever the limits and the age of the answer, and neither is green", () => {
    for (const state of ["on", "suspended"])
      for (const reported_at of NOT_SINCE)
        for (const figures_match of [true, null])
          for (const age of ["current", "late", "unknown"] as const) {
            const v = yes(state, reported_at, SUSPENDED, { figures_match });
            const h = switchHead(v, age);
            const name = `${state} ${String(reported_at)} ${String(figures_match)} ${age}`;
            expect(readOf(v), name).toBe("unanswered");
            expect(armingOf(v, age), name).toBe(age === "current" ? "unanswered" : "late");
            expect(h.tone, name).toBe("warn");
            expect(h.word, name).toMatch(/^Yes in, not answered yet/);
            expect(h.word, name).not.toMatch(/\bon\b|\boff\b|suspended/i);
            expect(h.sentence, name).not.toMatch(/arming is on\.|arming is off|^Off|stays suspended|switch it on again/i);
            expect(h.sentence, name).toMatch(/Do not count on it being off\.$/);
          }
  });

  it("an old answer says the same as what it said when last read", () => {
    expect(switchHead(yes("on", after(-1)), "late")).toEqual({ word: "Yes in, not answered yet, but late", tone: "warn", unknown: true, sentence: `When last read: y${ON.slice(1)}` });
    expect(switchHead(yes("on", after(-1)), "unknown")).toEqual({ word: "Yes in, not answered yet, age unknown", tone: "warn", unknown: true, sentence: `By an answer of no known age: y${ON.slice(1)}` });
  });

  it("a yes whose own time is missing or cannot be read has no report known to be later than it", () => {
    for (const granted_at of [null, undefined, "yesterday", "2026-12-01"]) {
      expect(readOf(yes("on", after(60), {}, { granted_at })), String(granted_at)).toBe("unanswered");
      expect(readOf(yes("suspended", after(60), SUSPENDED, { granted_at })), String(granted_at)).toBe("unanswered");
    }
  });

  it("times are compared as instants, to the millisecond and whatever their offsets: a report of the same millisecond is not later", () => {
    const at = (granted_at: string, reported_at: string) => readOf(yes("on", reported_at, {}, { granted_at, figures_checked_at: "2026-12-01T14:58:00Z" }));
    expect(at("2026-12-01T14:55:00.123000+00:00", "2026-12-01T14:55:00.123999+00:00")).toBe("unanswered");
    expect(at("2026-12-01T14:55:00.123000+00:00", "2026-12-01T14:55:00.124000+00:00")).toBe("on");
    expect(at("2026-12-01T14:55:00+00:00", "2026-12-02T01:55:01+11:00")).toBe("on");
    expect(at("2026-12-02T01:55:00+11:00", "2026-12-01T14:54:59Z")).toBe("unanswered");
  });

  it("on from a report later than the yes is on, and green when the limits match", () => {
    for (const s of [0.001, 1, 30, 240, 241, 3600]) {
      const v = yes("on", after(s));
      expect(readOf(v), String(s)).toBe("on");
      expect(switchHead(v, "current"), String(s)).toEqual({ word: "On", tone: "good", unknown: false, sentence: "Automatic arming is on." });
    }
  });

  it("suspended from a report up to four minutes after the yes: still suspended, why that can be, when to look again and what to do then", () => {
    expect(YES_COUNTED_WITHIN_S).toBe(240);
    for (const s of [0.001, 1, 32, 61, 240]) {
      const v = yes("suspended", after(s), SUSPENDED);
      expect(readOf(v), String(s)).toBe("still_suspended");
      expect(switchHead(v, "current"), String(s)).toEqual({ word: "Still suspended", tone: "warn", unknown: false, sentence: STILL });
    }
    const v = yes("suspended", after(32), SUSPENDED);
    expect(switchHead(v, "late")).toMatchObject({ word: "Still suspended, but late", tone: "warn", sentence: `When last read: s${STILL.slice(1)}` });
    expect(armingOf(v, "late")).toBe("late");
    // It is never said as a fact that the yes was dropped, and never as off.
    expect(STILL).not.toMatch(/dropped|does not count|did not count|arming is off|stays suspended/);
  });

  it("a suspension dated before the yes, or up to a minute after it, decides nothing: a stop is dated at or after the newest yes the order service has read", () => {
    for (const since of [after(-600), after(0), after(5), after(60)]) {
      expect(readOf(yes("suspended", after(100), { reason_code: "KILL", since })), String(since)).toBe("still_suspended");
      expect(readOf(yes("suspended", after(241), { reason_code: "KILL", since })), String(since)).toBe("suspended");
      expect(readOf(yes("suspended", after(-1), { reason_code: "KILL", since })), String(since)).toBe("unanswered");
    }
  });

  // A report in the first four minutes after the yes that says suspended is not always one to wait out.
  const RED = { word: "Suspended", tone: "bad", unknown: false };
  const STAYS = /^Suspended since .+ because .+\. It stays suspended until the cause is fixed and you switch it on again\.$/;

  it("a suspension dated more than a minute after the yes is a new fault: suspended, in red, the cause and then a new yes", () => {
    expect(NEW_STOP_AFTER_S).toBe(60);
    for (const s of [60.001, 61, 100, 199]) {
      const v = yes("suspended", after(200), { reason_code: "KILL", since: after(s) });
      expect(readOf(v), String(s)).toBe("suspended");
      expect(switchHead(v, "current"), String(s)).toMatchObject(RED);
      expect(switchHead(v, "current").sentence, String(s)).toMatch(STAYS);
      expect(switchHead(v, "current").sentence).not.toMatch(/look again|still says so/i);
    }
    // A minute exactly is not yet more than one.
    expect(readOf(yes("suspended", after(200), { reason_code: "KILL", since: after(60) }))).toBe("still_suspended");
    expect(switchHead(yes("suspended", after(200), { reason_code: "KILL", since: after(60) }), "current")).toMatchObject({ word: "Still suspended", tone: "warn" });
  });

  it("so is a latch of any kind, and a marker that cannot be read, whatever time they carry", () => {
    for (const reason_code of ["LATCH", "LATCH_DAY", "LATCH_WEEK", "LATCH_UNPROTECTED", "LATCH_UNREADABLE", "LATCH_SOMETHING_NEW", "AUTO_MARK_UNREADABLE"])
      for (const since of [SINCE, after(0), after(30), null]) {
        const v = yes("suspended", after(100), { reason_code, since });
        expect(readOf(v), `${reason_code} ${String(since)}`).toBe("suspended");
        expect(switchHead(v, "current"), reason_code).toMatchObject(RED);
        expect(switchHead(v, "current").sentence, reason_code).toMatch(STAYS);
      }
    // Any other reason, and none, dated before the yes: it may still be the stop this yes was given to lift.
    for (const reason_code of ["KILL", "AUTO_RESTART", "RECONCILE_MISMATCH", "NO_LATCH", "AUTO_MARK", "latch", null]) expect(readOf(yes("suspended", after(100), { reason_code, since: SINCE })), String(reason_code)).toBe("still_suspended");
  });

  it("and one whose time is missing or cannot be read: the careful side is red", () => {
    for (const since of [null, undefined, "yesterday", "2026-12-01", 5, {}]) {
      const v = yes("suspended", after(100), { reason_code: "KILL", since });
      expect(readOf(v), String(since)).toBe("suspended");
      expect(switchHead(v, "current"), String(since)).toEqual({ ...RED, sentence: "Suspended since a time that was not reported because a kill was set. It stays suspended until the cause is fixed and you switch it on again." });
    }
  });

  it("none of this is asked of a report that is not later than the yes, nor of one more than four minutes after it", () => {
    for (const sw of [{ reason_code: "LATCH_DAY", since: SINCE }, { reason_code: "KILL", since: null }]) {
      expect(readOf(yes("suspended", after(-1), sw))).toBe("unanswered");
      expect(readOf(yes("suspended", after(241), sw))).toBe("suspended");
    }
  });

  it("suspended from a report more than four minutes after the yes is a suspension: the cause, and then a new yes", () => {
    for (const s of [240.001, 241, 300, 86_400]) {
      const v = yes("suspended", after(s), SUSPENDED);
      expect(readOf(v), String(s)).toBe("suspended");
      expect(switchHead(v, "current"), String(s)).toEqual({ word: "Suspended", tone: "bad", unknown: false, sentence: SETTLED });
    }
  });

  it("changes nothing of the other readings: other limits, no report in time, off, and an answer with no yes in force", () => {
    for (const reported_at of NOT_SINCE) {
      expect(readOf(yes("on", reported_at, {}, { figures_match: false })), String(reported_at)).toBe("limits_differ");
      expect(readOf(yes("not_known", reported_at)), String(reported_at)).toBe("unreported");
      expect(switchHead(yes("not_known", reported_at), "current").sentence).toBe("Not known: your yes stands, but the order service has not reported. The desk may still arm itself. To be sure it does not, switch it off here.");
      expect(readOf(yes("off", reported_at, {}, { granted: false })), String(reported_at)).toBe("off");
      expect(readOf(yes("on", reported_at, {}, { granted: false })), String(reported_at)).toBe("not_known");
      // The api says suspended only of a yes in force. An answer that does not is no yes to wait for.
      for (const granted of [false, null]) expect(readOf(yes("suspended", reported_at, SUSPENDED, { granted })), String(reported_at)).toBe("suspended");
    }
  });

  it("the answer to a yes the api took says beside it that this alone does not switch it on, and to look again", () => {
    const ok = { record: { type: "standing_grant" }, audit: { seq: 12, hash: "00" } };
    expect(NOT_ON_YET_WORDS).toBe("This alone does not switch it on: the order service has to answer your yes first. It is on only when the state on this page says so: look again in a few minutes.");
    // The line stays while the state beside it is read anew: it says nothing that a later "on" would make untrue.
    expect(NOT_ON_YET_WORDS).not.toMatch(/is not on|not on yet|has not answered/);
    expect(standingOutcome("standing_grant", 200, ok)).toMatchObject({ tone: "good", headline: "Accepted and audited" });
    expect(notOnYetWords("standing_grant", standingOutcome("standing_grant", 200, ok))).toBe(NOT_ON_YET_WORDS);
    // Taken without an audit entry, or with the audit row not written: it was taken all the same.
    expect(notOnYetWords("standing_grant", standingOutcome("standing_grant", 200, { record: {}, audit: null }))).toBe(NOT_ON_YET_WORDS);
    expect(notOnYetWords("standing_grant", standingOutcome("standing_grant", 500, { error: "EFFECT_APPLIED", codes: ["EFFECT_APPLIED"] }))).toBe(NOT_ON_YET_WORDS);
  });

  it("says so of nothing else: a withdrawal, a refusal, an answer that is not known, or none", () => {
    const ok = { record: { type: "standing_revoke" }, audit: { seq: 12, hash: "00" } };
    expect(notOnYetWords("standing_revoke", standingOutcome("standing_revoke", 200, ok))).toBeNull();
    expect(notOnYetWords("standing_revoke", standingOutcome("standing_revoke", 500, { error: "EFFECT_APPLIED", codes: ["EFFECT_APPLIED"] }))).toBeNull();
    for (const [status, body] of [[403, { error: "STEP_UP_REFUSED", codes: ["STEP_UP_INVALID"] }], [422, { error: "GRANT_REFUSED", codes: ["KILL_IN_FORCE"] }], [200, "<html>"], [200, {}], [502, {}], [500, { error: "INTERNAL" }], [504, { error: "API_NO_ANSWER" }]] as const) {
      expect(notOnYetWords("standing_grant", standingOutcome("standing_grant", status, body)), `${status}`).toBeNull();
    }
    expect(notOnYetWords("standing_grant", null)).toBeNull();
    expect(notOnYetWords("standing_grant", { tone: "bad", headline: "Not sent", detail: "x" })).toBeNull();
  });
});
