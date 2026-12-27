import { describe, expect, it } from "vitest";
import { lateHeadline, lateSentence, morningView, reportedNight, tonightOf, type Fact, type MorningInput, type Night, type Stop } from "@/lib/morning";
import { LIMITS_DIFFER_WORDS } from "@/lib/standing-switch";
import type { Calendar } from "@/lib/types";

// The morning page's rules, on invented nights. A week in February, New York in winter (UTC-5): Mon the 8th to Fri the
// 12th are sessions (Wed a half day), the weekend is closed, and Mon the 15th is a holiday here.
type Day = Calendar["days"][number];
const day = (date: string, open: string | null = "09:30:00", close: string | null = "16:00:00", half = false): Day => ({ date, open: open && `${date}T${open}-05:00`, close: close && `${date}T${close}-05:00`, half_day: half });
const shut = (date: string): Day => day(date, null, null);
const WEEK: Day[] = [day("2027-02-08"), day("2027-02-09"), day("2027-02-10", "09:30:00", "13:00:00", true), day("2027-02-11"), day("2027-02-12"), shut("2027-02-13"), shut("2027-02-14"), shut("2027-02-15"), day("2027-02-16")];
const at = (iso: string) => Date.parse(iso);

const SESSION: Night = { kind: "session", day: "2027-02-09", runningNow: false };
const WEEKEND: Night = { kind: "closed", day: "2027-02-13", lastSession: "2027-02-12", runningNow: false };

/** What an answer of this reading says when nothing else is given: a yes stands for each that needs one. */
const saidBy = (auto: MorningInput["auto"]): MorningInput["autoSaid"] => ({ arming: auto === "late" ? "on" : auto, granted: auto === "off" ? false : auto === "not_known" ? null : true });

/** A night on which everything was read and was good. Each test changes one thing. */
function night(over: Partial<MorningInput> = {}): MorningInput {
  return {
    night: SESSION,
    armRecordInControl: { fact: "yes", day: "2027-02-09" },
    armTakenUp: { fact: "yes", day: "2027-02-09" },
    whyNotArmed: null,
    stops: { read: "yes", events: [] },
    latches: [],
    trades: { read: "yes", count: 1 },
    account: { positionsOpen: 0, withoutStop: 0, workingOrders: 0, fresh: "yes", brokerViewOk: "yes", openSeenBeforeClose: false },
    engineLimitSeen: true,
    unaccounted: [],
    books: { state: "read", day: "2027-02-09", result: "OK", mismatches: 0, orphans: 0 },
    botFinished: { fact: "yes", day: "2027-02-09" },
    pageKnownLost: "no",
    oneContractTest: "passed",
    backupDay: "2027-02-09",
    auto: "off",
    autoSaid: saidBy(over.auto ?? "off"),
    ...over,
  };
}
const kind = (over: Partial<MorningInput> = {}) => morningView(night(over)).verdict.kind;
const row = (v: ReturnType<typeof morningView>, key: string) => v.rows.find((r) => r.key === key)!;
const flat = night().account;

describe("the verdict: the first rule that applies decides", () => {
  it("a night that was read whole, for its own session, with nothing wrong, worked", () => {
    const v = morningView(night());
    expect(v.verdict).toMatchObject({ kind: "green", word: "Worked", headline: "Worked as planned" });
    expect(v.needsYou).toEqual([]);
    expect(v.rows.map((r) => r.label)).toEqual(["Bot ran start to finish", "Armed", "Trades", "Everything closed", "Books match the broker"]);
    expect(v.rows.every((r) => r.chip.word !== "" && r.note !== "")).toBe(true);
  });

  describe("a problem: a fault that was read decides, however little else was", () => {
    const reds: [string, Partial<MorningInput>, RegExp][] = [
      ["a fault disarm", { stops: { read: "yes", events: [{ what: "disarm", by: "system", code: "JOURNAL_FAILURE", since: null }] } }, /switched trading off/],
      ["a disarm by the system that gives no reason", { stops: { read: "yes", events: [{ what: "disarm", by: "system", code: null, since: null }] } }, /switched trading off/],
      ["a kill the owner did not set", { stops: { read: "yes", events: [{ what: "kill", by: "system", engine: null, standing: true }] } }, /kill switch/],
      ["a position open after the close", { account: { ...flat, positionsOpen: 1 } }, /1 position still open after the close/],
      ["a position without a stop", { account: { ...flat, positionsOpen: 2, withoutStop: 1 } }, /1 position without a stop/],
      ["books that do not match", { books: { state: "read", day: "2027-02-09", result: "RECONCILE_MISMATCH", mismatches: 1, orphans: 0 } }, /books do not match/],
      ["a position the end-of-day check found still held", { books: { state: "read", day: "2027-02-09", result: "EOD_NOT_FLAT", mismatches: 0, orphans: 0 } }, /end-of-day check found a position still held/],
      ["a page known to be lost", { pageKnownLost: "yes" }, /known to be lost/],
      ["an order at the broker the desk did not send", { unaccounted: ["order"] }, /an order the desk did not send/],
      ["a position at the broker the desk cannot explain", { unaccounted: ["position"] }, /positions do not agree/],
    ];
    it.each(reds)("%s", (_name, over, headline) => {
      const v = morningView(night(over));
      expect(v.verdict.kind).toBe("red");
      expect(v.verdict.word).toBe("Problem");
      expect(v.verdict.headline).toMatch(headline);
      expect(v.needsYou.length).toBeGreaterThan(0);
    });
    it.each(reds)("%s stays red when the rest of the night cannot be seen", (_name, over) => {
      expect(kind({ books: { state: "not_visible" }, botFinished: { fact: "not_visible", day: null }, trades: { read: "not_known", count: null }, ...over })).toBe("red");
    });
    it("a position seen open in an old reading is still red, said as last heard", () => {
      const v = morningView(night({ account: { ...flat, positionsOpen: 1, fresh: "no" } }));
      expect(v.verdict.kind).toBe("red");
      expect(v.verdict.headline).toMatch(/when last heard/);
    });
    it("names every fault, the first in the headline and the others after it", () => {
      const v = morningView(night({ pageKnownLost: "yes", account: { ...flat, positionsOpen: 1 } }));
      expect(v.verdict.headline).toMatch(/still open after the close/);
      expect(v.verdict.sentence).toMatch(/known to be lost/);
      expect(v.needsYou).toHaveLength(2);
    });
  });

  describe("a problem: every latch a snapshot row carries", () => {
    const WORDS: [string, RegExp][] = [
      // The names execution's snapshot lists today: the latch's own name, in capitals.
      ["DAY", /the loss limit for the day is on/],
      ["WEEK", /the loss limit for the week is on/],
      ["CORRELATED", /engines lost together/],
      ["ENGINE", /an engine reached its own loss limit/],
      ["UNPROTECTED", /a position was left without a stop/],
      ["STOP_SLIPPAGE", /stops filled worse than they should/],
      ["FOLDER", /the latch files could not be read/],
      // The same latches named as an alert names them, with the prefix or the reason: the same words.
      ["LATCH_UNPROTECTED", /a position was left without a stop/],
      ["DAY_LOSS", /the loss limit for the day is on/],
      ["ENGINE_SILENT", /an engine went silent/],
      ["LATCH_ENGINE_SILENT", /an engine went silent/],
      ["LATCH_EXIT_NOT_FLAT", /an exit did not get the position flat/],
      ["LATCH_SELL_REFUSED", /the broker refused a sell/],
      ["LATCH_HELD_PAST_CLOSE", /a position was held past the close/],
      ["LATCH_BLIND_EXITS", /exits were sent blind more than once/],
    ];
    it.each(WORDS)("%s is red and said in plain words", (code, words) => {
      const v = morningView(night({ latches: [code] }));
      expect(v.verdict.kind).toBe("red");
      expect(v.verdict.headline).toMatch(words);
    });
    it("a latch code with no words here is red too, shown as its own code and never hidden", () => {
      const v = morningView(night({ latches: ["LATCH_NEW_ONE"] }));
      expect(v.verdict.kind).toBe("red");
      expect(v.verdict.headline).toBe("A latch tripped (LATCH_NEW_ONE)");
      // A code that happens to be a name every object has is still only a code.
      expect(morningView(night({ latches: ["constructor"] })).verdict.headline).toBe("A latch tripped (constructor)");
      expect(morningView(night({ stops: { read: "yes", events: [{ what: "disarm", by: "system", code: "toString", since: null }] } })).verdict.headline).toMatch(/\(code toString\)$/);
    });
    it("a loss limit that tripped arrives as a latch, and is a problem like any other", () => {
      const v = morningView(night({ latches: ["DAY"] }));
      expect(v.verdict.kind).toBe("red");
      expect(v.verdict.headline).toBe("A safety latch is on: the loss limit for the day is on");
      expect(v.needsYou.length).toBeGreaterThan(0);
    });
    it("one latch under two names is said once", () => {
      const v = morningView(night({ latches: ["DAY", "DAY_LOSS"] }));
      expect(v.verdict.sentence).not.toMatch(/Also/);
    });
    it("every latch is named, not only the first", () => {
      const v = morningView(night({ latches: ["LATCH_SELL_REFUSED", "ODD_CODE"] }));
      expect(`${v.verdict.headline} ${v.verdict.sentence}`).toMatch(/the broker refused a sell/);
      expect(`${v.verdict.headline} ${v.verdict.sentence}`).toContain("a latch tripped (ODD_CODE)");
    });
    it("a latch is red on a closed day and while the rest is not known", () => {
      expect(kind({ night: WEEKEND, latches: ["LATCH_ENGINE_SILENT"] })).toBe("red");
      expect(kind({ night: { kind: "not_known" }, latches: ["LATCH_ENGINE_SILENT"] })).toBe("red");
    });
  });

  describe("not known: something the verdict rests on was not read for this session", () => {
    const missing: [string, Partial<MorningInput>][] = [
      ["the session's arming", { armRecordInControl: { fact: "not_known", day: null } }],
      ["its stops and kills", { stops: { read: "not_known", events: [] } }],
      ["the trades", { trades: { read: "not_known", count: null } }],
      ["positions that could not be read", { account: { ...flat, positionsOpen: null } }],
      ["working orders that could not be read", { account: { ...flat, workingOrders: null } }],
      ["the books check", { books: { state: "not_known" } }],
      ["the bot's finish", { botFinished: { fact: "not_known", day: null } }],
      ["the calendar", { night: { kind: "not_known" } }],
    ];
    it.each(missing)("%s", (_name, over) => {
      const v = morningView(night(over));
      expect(v.verdict).toMatchObject({ kind: "not_known", word: "Not known", headline: "Do not assume it worked" });
      // Never "nothing needs you" over a night that could not be seen: what is missing, and where to look.
      expect(v.needsYou.length > 0 || /cannot check the whole night/.test(v.needsNote)).toBe(true);
      expect(v.needsNote).not.toMatch(/needs you/i);
    });
    it("says the owner's own stop too: it is known, though the rest is not", () => {
      const stopped = (standing: boolean) => morningView(night({ books: { state: "not_visible" }, stops: { read: "yes", events: [{ what: "disarm", by: "owner", openingRow: false, standing }] } })).verdict;
      expect(stopped(true)).toMatchObject({ kind: "not_known" });
      expect(stopped(true).sentence).toMatch(/^You switched trading off, and it is still off\. .*This page could not see/);
      expect(stopped(false).sentence).toMatch(/^You switched trading off, and that stop is no longer on\. .*This page could not see/);
    });
    it("asks the reader for nothing he cannot do: what the console cannot show is said once, and is no task", () => {
      const v = morningView(night({ books: { state: "not_visible" }, botFinished: { fact: "not_visible", day: null }, armTakenUp: { fact: "not_visible", day: null } }));
      expect(v.needsYou).toEqual([]);
      expect(v.needsNote).toMatch(/Nothing you can do on this page/);
    });
    it.each<[string, Partial<MorningInput>]>([
      ["the arming", { armRecordInControl: { fact: "not_visible", day: null } }],
      ["the books check", { books: { state: "not_visible" } }],
      ["the bot's finish", { botFinished: { fact: "not_visible", day: null } }],
    ])("%s the api does not serve yet is not known, and its row says not visible here", (_name, over) => {
      const v = morningView(night(over));
      expect(v.verdict.kind).toBe("not_known");
      expect(v.rows.some((r) => r.chip.word === "Not visible here" && r.note === "Not shown on this console yet.")).toBe(true);
      // Plain words only: the reader is not asked to know what an api or a night record is.
      expect(JSON.stringify(v)).not.toMatch(/\bapi\b|night record/i);
    });
    it.each<[string, Partial<MorningInput>]>([
      ["an arming record", { armRecordInControl: { fact: "yes", day: "2027-02-08" } }],
      ["a books check", { books: { state: "read", day: "2027-02-08", result: "OK", mismatches: 0, orphans: 0 } }],
      ["an arming taken up", { armTakenUp: { fact: "yes", day: "2027-02-08" } }],
      ["a bot finish", { botFinished: { fact: "yes", day: "2027-02-08" } }],
    ])("%s for another session says nothing of this one", (_name, over) => {
      expect(kind(over)).toBe("not_known");
    });
    it("is decided before the owner's own stop, a day with no session and a night to check", () => {
      const unknown: Partial<MorningInput> = { botFinished: { fact: "not_visible", day: null } };
      expect(kind({ ...unknown, stops: { read: "yes", events: [{ what: "kill", by: "owner", engine: null, standing: true }] } })).toBe("not_known");
      expect(kind({ ...unknown, armRecordInControl: { fact: "no", day: "2027-02-09" } })).toBe("not_known");
    });
  });

  describe("the owner's own stop is said as that, and not as a fault", () => {
    it.each<[string, Stop]>([
      ["a kill", { what: "kill", by: "owner", engine: null, standing: true }],
      ["a disarm", { what: "disarm", by: "owner", openingRow: false, standing: true }],
    ])("%s", (_name, stop) => {
      const v = morningView(night({ armRecordInControl: { fact: "no", day: "2027-02-09" }, stops: { read: "yes", events: [stop] } }));
      expect(v.verdict).toMatchObject({ kind: "owner_off", word: "Off by you" });
      expect(v.verdict.sentence).toMatch(/not a fault/);
      expect(v.verdict.sentence).toMatch(/^Your stop is not a fault\. It is still on/);
      expect(morningView(night({ stops: { read: "yes", events: [{ ...stop, standing: false } as Stop] } })).verdict).toMatchObject({ kind: "own_stop", sentence: expect.stringMatching(/, and that stop is no longer on\./) });
      expect(v.needsYou).toEqual([]);
    });
    it("is decided before a day with no session, a night to check and a night that worked", () => {
      const stops = { read: "yes" as Fact, events: [{ what: "disarm", by: "owner", openingRow: false, standing: true } as Stop] };
      expect(kind({ stops })).toBe("owner_off");
      expect(kind({ stops, night: WEEKEND })).toBe("owner_off");
    });
    it("a fault beside the owner's stop is still red", () => {
      expect(kind({ stops: { read: "yes", events: [{ what: "kill", by: "owner", engine: null, standing: true }, { what: "disarm", by: "system", code: "CLOCK_SKEW", since: null }] } })).toBe("red");
    });
  });

  describe("a day with no session", () => {
    // Only the calendar, the control state and what is open now are needed: no session, so no books and no bot.
    const quiet: Partial<MorningInput> = { night: WEEKEND, armRecordInControl: { fact: "not_known", day: null }, trades: { read: "not_known", count: null }, books: { state: "not_visible" }, botFinished: { fact: "not_visible", day: null } };
    it("reads closed once the little such a day rests on was read", () => {
      const v = morningView(night(quiet));
      expect(v.verdict).toMatchObject({ kind: "closed", word: "Closed" });
      expect(v.verdict.sentence).toContain("Fri, Feb 12");
      // The rows tell of that session, and what could not be seen of it is said: closed is not "it went well".
      expect(v.rowsAbout).toBe("2027-02-12");
      expect(v.verdict.sentence).toMatch(/could not see .*books match the broker.*do not count that session as checked/);
      expect(v.needsYou).toEqual([]);
    });
    it("says so when the last session is not in the calendar it read", () => {
      expect(morningView(night({ ...quiet, night: { ...WEEKEND, lastSession: null } })).verdict.sentence).toMatch(/last session is not in the calendar/);
    });
    it("is red with a position open", () => {
      expect(kind({ ...quiet, account: { ...flat, positionsOpen: 1 } })).toBe("red");
    });
    it("is not known when the control state or the positions could not be read", () => {
      expect(kind({ ...quiet, stops: { read: "not_known", events: [] } })).toBe("not_known");
      expect(kind({ ...quiet, account: { ...flat, positionsOpen: null } })).toBe("not_known");
    });
  });

  describe("a night to check: it ended clean, but something did not run", () => {
    it("did not arm, with the reason when there is one", () => {
      const v = morningView(night({ armRecordInControl: { fact: "no", day: "2027-02-09" }, trades: { read: "yes", count: 0 } }));
      expect(v.verdict).toMatchObject({ kind: "amber", word: "Check", headline: "It did not arm" });
      expect(row(v, "armed").note).toMatch(/not shown on this console yet/);
      expect(v.needsYou.length).toBeGreaterThan(0);
      const why = morningView(night({ armRecordInControl: { fact: "no", day: "2027-02-09" }, whyNotArmed: "The pre-open check failed." }));
      expect(row(why, "armed").note).toContain("The pre-open check failed.");
    });
    it("the bot did not run to its finish", () => {
      const v = morningView(night({ botFinished: { fact: "no", day: "2027-02-09" } }));
      expect(v.verdict.kind).toBe("amber");
      expect(row(v, "bot").chip.word).toBe("No");
    });
    it("an order still working after the close, with no position", () => {
      const v = morningView(night({ account: { ...flat, workingOrders: 2 } }));
      expect(v.verdict.kind).toBe("amber");
      expect(row(v, "closed").chip.word).toBe("No");
    });
  });

  describe("a night that worked", () => {
    it("holds no result of a trade: a losing trade and a winning one read the same", () => {
      // The input holds how many trades closed and nothing of what they made, so no figure can change the verdict.
      expect(Object.keys(night().trades).sort()).toEqual(["count", "read"]);
      expect(kind({ trades: { read: "yes", count: 3 } })).toBe("green");
    });
    it.each<[MorningInput["oneContractTest"], RegExp]>([
      ["passed", /passed/i],
      ["not_yet", /not yet/i],
      ["failed", /failed/i],
      ["not_known", /not known/i],
      ["not_visible", /not visible here/i],
    ])("a night with no trade still worked, and the one-contract test has a line of its own: %s", (test, words) => {
      const v = morningView(night({ trades: { read: "yes", count: 0 }, oneContractTest: test }));
      expect(v.verdict.kind).toBe("green");
      expect(v.oneContractTest?.chip.word).toMatch(words);
    });
    it("a failed one-contract test is put to the owner, whatever the verdict", () => {
      expect(morningView(night({ oneContractTest: "failed" })).needsYou.join(" ")).toMatch(/one-contract test/);
    });
  });

  describe("the trades row is a count and a word, never a figure of money", () => {
    it.each<[MorningInput["trades"], string]>([
      [{ read: "yes", count: 0 }, "None"],
      [{ read: "yes", count: 1 }, "1 trade"],
      [{ read: "yes", count: 3 }, "3 trades"],
      [{ read: "not_known", count: 2 }, "At least 2"],
      [{ read: "not_known", count: 0 }, "Not known"],
      [{ read: "not_known", count: null }, "Not known"],
      [{ read: "yes", count: null }, "Not known"],
      [{ read: "not_visible", count: null }, "Not visible here"],
    ])("%o reads %s", (trades, word) => {
      const v = morningView(night({ trades }));
      expect(row(v, "trades").chip.word).toBe(word);
      // A count that is not whole is never a green night.
      expect(v.verdict.kind).toBe(trades.read === "yes" && trades.count !== null ? "green" : "not_known");
      expect(JSON.stringify(v)).not.toMatch(/\$|USD/);
    });
  });
});

describe("what must not be taken for something else", () => {
  it("the arming is its record and execution's taking it up, each named for what it is: an engine that is running is neither", () => {
    expect(Object.keys(night()).filter((k) => /arm/i.test(k))).toEqual(["armRecordInControl", "armTakenUp", "whyNotArmed"]);
    // The bot ran from start to finish and the control state holds no arming: it did not arm.
    const v = morningView(night({ botFinished: { fact: "yes", day: "2027-02-09" }, armRecordInControl: { fact: "no", day: "2027-02-09" } }));
    expect(row(v, "bot").chip.word).toBe("Yes");
    expect(row(v, "armed").chip.word).toBe("None on record");
    expect(v.verdict.kind).toBe("amber");
  });

  describe("an arming on record is a request: only execution taking it up is armed", () => {
    it.each<[Fact, string]>([
      ["not_visible", "On record"],
      ["not_known", "On record"],
    ])("a record with its taking up %s is said as a record, and the night is not known", (fact, word) => {
      const v = morningView(night({ armTakenUp: { fact, day: null } }));
      expect(row(v, "armed").chip).toMatchObject({ word, unknown: true });
      expect(row(v, "armed").chip.tone).not.toBe("good");
      expect(v.verdict.kind).toBe("not_known");
      expect(v.verdict.sentence).toMatch(/whether the arming was taken up/);
    });
    it("a record that was not taken up did not arm", () => {
      const v = morningView(night({ armTakenUp: { fact: "no", day: "2027-02-09" } }));
      expect(v.verdict).toMatchObject({ kind: "amber", headline: "It did not arm" });
      expect(row(v, "armed").chip.word).toBe("Not taken up");
    });
    it("nothing on record is nothing to take up: whatever is said of the taking up, it did not arm", () => {
      for (const fact of ["yes", "no", "not_known", "not_visible"] as const) expect(kind({ armRecordInControl: { fact: "no", day: "2027-02-09" }, armTakenUp: { fact, day: "2027-02-09" } })).toBe("amber");
    });
  });

  describe("the books: a match is the check's OK with zero in both of its counts", () => {
    const books = (result: string, mismatches: number | null, orphans: number | null): Partial<MorningInput> => ({ books: { state: "read", day: "2027-02-09", result, mismatches, orphans } });
    it("OK, none and none is a match", () => {
      expect(row(morningView(night(books("OK", 0, 0))), "books").chip.word).toBe("Yes");
    });
    it.each<[string, number | null, number | null]>([
      ["a count of mismatches that is missing", null, 0],
      ["a count of orphans that is missing", 0, null],
    ])("OK with %s is not known", (_name, m, o) => {
      const v = morningView(night(books("OK", m, o)));
      expect(v.verdict.kind).toBe("not_known");
      expect(row(v, "books").chip.word).toBe("Not known");
    });
    it("OK with an order nobody accounts for is not a match", () => {
      expect(kind(books("OK", 0, 1))).toBe("red");
      expect(kind(books("OK", 2, 0))).toBe("red");
    });
    it("a check that found a difference is not a match, with or without its counts", () => {
      expect(kind(books("RECONCILE_MISMATCH", 0, 0))).toBe("red");
      expect(kind(books("RECONCILE_MISMATCH", null, null))).toBe("red");
    });
    it.each(["EOD_RECONCILE_FAILED", "EOD_RECONCILE_BROKER_UNREADABLE", "EOD_POSITIONS_UNREADABLE", "SOME_NEW_CODE"])("a check that could not be made (%s) is not known: neither a match nor a difference", (code) => {
      for (const n of [null, 0]) {
        const v = morningView(night(books(code, n, n)));
        expect(v.verdict.kind).toBe("not_known");
        expect(row(v, "books").chip.word).toBe("Not known");
      }
      // A difference it did count is still one.
      expect(kind(books(code, 1, null))).toBe("red");
    });
  });

  it("a closed day tells of the last session, and its faults stay a problem until the next one", () => {
    const friday = { armRecordInControl: { fact: "yes" as Fact, day: "2027-02-12" }, armTakenUp: { fact: "yes" as Fact, day: "2027-02-12" }, botFinished: { fact: "yes" as Fact, day: "2027-02-12" } };
    const books = (result: string): MorningInput["books"] => ({ state: "read", day: "2027-02-12", result, mismatches: 0, orphans: 0 });
    const good = morningView(night({ night: WEEKEND, ...friday, books: books("OK") }));
    expect(good.verdict.kind).toBe("closed");
    expect(good.verdict.sentence).not.toMatch(/could not see/);
    expect(row(good, "books").chip.word).toBe("Yes");
    expect(kind({ night: WEEKEND, ...friday, books: books("RECONCILE_MISMATCH") })).toBe("red");
    // With no last session to tell of, the rows say there was none.
    const none = morningView(night({ night: { ...WEEKEND, lastSession: null } as Night }));
    expect(row(none, "books").chip.word).toBe("No session");
    expect(none.oneContractTest).toBeNull();
  });

  it("a fault from before the session says since when trading has been off", () => {
    const v = morningView(night({ stops: { read: "yes", events: [{ what: "disarm", by: "system", code: "LATCH", since: "2027-02-03" }] } }));
    expect(v.verdict.kind).toBe("red");
    expect(v.verdict.headline).toMatch(/on Wed, Feb 3, and nothing has armed it since/);
  });

  it("a fault whose day is not known says so, and never passes for the last night's own", () => {
    const v = morningView(night({ stops: { read: "yes", events: [{ what: "disarm", by: "system", code: "LATCH", since: "not_known" }] } }));
    expect(v.verdict.kind).toBe("red");
    expect(v.verdict.headline).toMatch(/on a day this page does not know/);
  });

  it("on a closed day the owner's own stop does not hide what was not seen of the last session, nor that the market was closed", () => {
    const v = morningView(night({ night: WEEKEND, books: { state: "not_visible" }, botFinished: { fact: "not_visible", day: null }, stops: { read: "yes", events: [{ what: "kill", by: "owner", engine: null, standing: true }] } }));
    expect(v.verdict.kind).toBe("owner_off");
    expect(v.verdict.sentence).toMatch(/market was closed\. The last session was Fri, Feb 12\. .*could not see .*do not count that session as checked/);
    expect(v.needsNote).toMatch(/could not check the whole of the last session/);
    // The same under Closed.
    expect(morningView(night({ night: WEEKEND, books: { state: "not_visible" } })).needsNote).toMatch(/could not check the whole of the last session/);
  });

  it("a kill switch on one engine names it, and never says that the whole desk is off", () => {
    const kill = (engine: string | null): MorningInput["stops"]["events"][number] => ({ what: "kill", by: "owner", engine, standing: true });
    const one = morningView(night({ stops: { read: "yes", events: [kill("gap_hunter")] } })).verdict;
    expect(one.headline).toBe("You set the kill switch of Gap Hunter");
    expect(one.sentence).toMatch(/still on: Gap Hunter opens no trade until you lift it\. An engine's switch stops that engine only/);
    expect(one.sentence).not.toMatch(/the desk opens no trade/);
    for (const events of [[kill(null)], [kill("gap_hunter"), kill(null)]]) expect(morningView(night({ stops: { read: "yes", events } })).verdict.sentence).toMatch(/the desk opens no trade until you lift it/);
    // A desk-wide stop that is over does not lend its reach to the engine's switch that is still on.
    const mixed = morningView(night({ stops: { read: "yes", events: [{ ...kill(null), standing: false } as Stop, kill("gap_hunter")] } })).verdict;
    expect(mixed.sentence).toMatch(/Gap Hunter opens no trade/);
  });

  it("what is said to be still on is only what is, when another stop of the owner's has ended", () => {
    const events = (list: Stop[], over: Partial<MorningInput> = {}) => morningView(night({ stops: { read: "yes", events: list }, ...over })).verdict;
    const engine = (name: string, standing: boolean): Stop => ({ what: "kill", by: "owner", engine: name, standing });
    const disarmed: Stop = { what: "disarm", by: "owner", openingRow: false, standing: false };
    expect(events([disarmed, engine("gap_hunter", true)], { books: { state: "not_visible" } }).sentence).toMatch(/^You set the kill switch of Gap Hunter, and it is still on\./);
    expect(events([disarmed, engine("gap_hunter", true)]).headline).toBe("You set the kill switch of Gap Hunter");
    expect(events([engine("options_clone", false), engine("gap_hunter", true)]).headline).toBe("You set the kill switch of Gap Hunter");
    expect(events([disarmed])).toMatchObject({ headline: "Worked, with a stop of yours", sentence: expect.stringContaining("You switched trading off, and that stop is no longer on.") });
  });

  it("an order last heard working is not known now: it may have filled since, so a closed day is not calm over it", () => {
    for (const over of [{ fresh: "no" as Fact }, { brokerViewOk: "no" as Fact }]) {
      const v = morningView(night({ night: WEEKEND, account: { ...flat, workingOrders: 2, ...over } }));
      expect(v.verdict.kind).toBe("not_known");
      expect(row(v, "closed").chip.word).toBe("Not known");
      expect(row(v, "closed").note).toMatch(/2 orders were working when last heard/);
      expect(v.needsYou.join(" ")).toMatch(/2 orders were working when last heard/);
      expect(JSON.stringify(v)).not.toMatch(/still working/);
    }
  });

  it("an arming on record that was not taken up is never said to be missing from the record", () => {
    const v = morningView(night({ armTakenUp: { fact: "no", day: "2027-02-09" }, books: { state: "not_visible" } }));
    expect(v.verdict.sentence).not.toMatch(/No arming is on record/);
  });

  it("a kill switch in force is on, and a disarm in force is off", () => {
    const said = (event: Stop) => morningView(night({ books: { state: "not_visible" }, stops: { read: "yes", events: [event] } })).verdict.sentence;
    expect(said({ what: "kill", by: "owner", engine: null, standing: true })).toMatch(/^You set a kill switch, and it is still on\./);
    expect(said({ what: "disarm", by: "owner", openingRow: false, standing: true })).toMatch(/^You switched trading off, and it is still off\./);
  });

  it("a position last seen before the close is never said to be open after it", () => {
    const v = morningView(night({ account: { ...flat, positionsOpen: 1, fresh: "no", openSeenBeforeClose: true } }));
    expect(v.verdict.kind).toBe("red");
    expect(v.verdict.headline).toBe("1 position was open when last heard, before the close");
    expect(row(v, "closed").note).toBe("1 position was open when last heard, before the close.");
    expect(JSON.stringify(v)).not.toMatch(/after the close/);
  });

  it("without the calendar a missing stop is no fault, since a session may be running, and it is still said", () => {
    const v = morningView(night({ night: { kind: "not_known" }, account: { ...flat, positionsOpen: 1, withoutStop: 1 } }));
    expect(v.verdict.kind).toBe("not_known");
    expect(v.needsYou.join(" ")).toMatch(/1 position without a stop/);
    expect(row(v, "closed").chip.word).toBe("Not known");
  });

  it("a session that never armed says so in the verdict, on a closed day too", () => {
    const none = { armRecordInControl: { fact: "no" as Fact, day: "2027-02-12" }, books: { state: "not_visible" as const } };
    expect(morningView(night({ night: WEEKEND, ...none })).verdict).toMatchObject({ kind: "closed", sentence: expect.stringContaining("No arming is on record for it.") });
    const v = morningView(night({ ...none, armRecordInControl: { fact: "no", day: "2027-02-09" } })).verdict;
    expect(v).toMatchObject({ kind: "not_known", sentence: expect.stringContaining("No arming is on record for the session.") });
  });

  it("while a session runs, a position the desk cannot explain is that session's too", () => {
    expect(kind({ night: { ...SESSION, runningNow: true }, unaccounted: ["position"] })).toBe("not_known");
  });

  it("while a session runs, what is open is that session's, not a fault of the last night", () => {
    for (const nightOf of [{ ...SESSION, runningNow: true }, { ...WEEKEND, runningNow: true }] as Night[]) {
      const v = morningView(night({ night: nightOf, account: { ...flat, positionsOpen: 1 }, unaccounted: ["order"] }));
      expect(v.verdict.kind).toBe("not_known");
      expect(row(v, "closed").chip.word).toBe("Not known");
    }
  });

  it("while a session runs, a held position without a stop at the broker is red and leads to Live: this is the front page", () => {
    for (const nightOf of [{ ...SESSION, runningNow: true }, { ...WEEKEND, runningNow: true }] as Night[]) {
      const v = morningView(night({ night: nightOf, account: { ...flat, positionsOpen: 2, withoutStop: 2 } }));
      expect(v.verdict).toMatchObject({ kind: "red", word: "Problem", headline: "2 positions without a stop at the broker now" });
      expect(v.needsYou[0]).toMatch(/^Open Live now.*Just after a purchase, or while a sale is being sent, there can be none for a moment\.$/);
      // How the night before ended stays not known.
      expect(row(v, "closed").chip.word).toBe("Not known");
    }
    const old = morningView(night({ night: { ...SESSION, runningNow: true }, account: { ...flat, positionsOpen: 1, withoutStop: 1, fresh: "no" } }));
    expect(old.verdict.headline).toBe("1 position without a stop at the broker when last heard");
  });

  it("while a session runs, what is told of the last one is told as that, and what holds now is not", () => {
    const running = { night: { ...SESSION, runningNow: true }, account: { ...flat, positionsOpen: 1, withoutStop: 1 }, armRecordInControl: { fact: "no" as Fact, day: "2027-02-09" } };
    const v = morningView(night(running)).verdict;
    expect(v.sentence).toBe("In the last session: it did not arm.");
    expect(lateSentence(v)).toBe("When last read, in the last session: it did not arm. This may no longer hold.");
    const books = { state: "read" as const, day: "2027-02-09", result: "RECONCILE_MISMATCH", mismatches: 1, orphans: 0 };
    expect(morningView(night({ ...running, latches: ["UNPROTECTED"], books })).verdict.sentence).toBe("Also: a safety latch is on: a position was left without a stop. In the last session: the books do not match the broker; it did not arm.");
    // With no session running it is all of the night reported.
    expect(morningView(night({ ...running, night: SESSION })).verdict.sentence).toMatch(/^Also: .*it did not arm\.$/);
  });

  describe("while a session runs, each fault stands where it belongs", () => {
    const running = { night: { ...SESSION, runningNow: true } as Night, account: { ...flat, positionsOpen: 1, withoutStop: 1 } };
    const disarm = (over: { since?: string | null; ended?: true }): Partial<MorningInput> => ({ stops: { read: "yes", events: [{ what: "disarm", by: "system", code: "JOURNAL_FAILURE", since: null, ...over }] } });
    const said = (over: Partial<MorningInput>) => morningView(night({ ...running, ...over })).verdict.sentence;
    it.each<[string, Partial<MorningInput>, string]>([
      ["the desk's own disarm that still holds", disarm({ since: "2027-02-08" }), "Also: the desk switched trading off by itself because its journal failed on Mon, Feb 8, and nothing has armed it since."],
      ["one of which nothing says that it ended", disarm({}), "Also: the desk switched trading off by itself because its journal failed."],
      ["a kill the owner did not set", { stops: { read: "yes", events: [{ what: "kill", by: "system", engine: null, standing: true }] } }, "Also: a kill switch was set, and not by you."],
      ["a lost alert", { pageKnownLost: "yes" }, "Also: an alert to you is known to be lost."],
      ["the week's loss limit", { latches: ["WEEK"] }, "Also: a safety latch is on: the loss limit for the week is on."],
    ])("%s holds now: under Also", (_, over, words) => expect(said(over)).toBe(words));
    it.each<[string, Partial<MorningInput>, string]>([
      ["a disarm that an arming ended", disarm({ since: "2027-02-08", ended: true }), "In the last session: the desk switched trading off by itself because its journal failed on Mon, Feb 8, and the desk was still off for the whole of that session."],
      ["a disarm made and ended within it", disarm({ ended: true }), "In the last session: the desk switched trading off by itself because its journal failed."],
      ["that day's loss limit, which is over", { latches: ["DAY_LOSS"] }, "In the last session: a safety latch was on: the loss limit for the day was on."],
      ["an engine's loss limit of that day", { latches: ["ENGINE"] }, "In the last session: a safety latch was on: an engine reached its own loss limit."],
    ])("%s is of the last session, and never reads as off or on now", (_, over, words) => expect(said(over)).toBe(words));
    it("of two disarms with the same words, one that still holds decides", () => {
      const two = [{ what: "disarm", by: "system", code: null, since: null, ended: true }, { what: "disarm", by: "system", code: null, since: null }] as Stop[];
      for (const events of [two, [...two].reverse()]) expect(said({ stops: { read: "yes", events } })).toMatch(/^Also: the desk switched trading off by itself/);
    });
    it("a fault that holds now has the headline over one of the last session, and is the first thing to do", () => {
      const kill = { what: "kill", by: "system", engine: null, standing: true } as Stop;
      const v = morningView(night({ night: running.night, latches: ["DAY"], stops: { read: "yes", events: [kill] } }));
      expect(v.verdict).toMatchObject({ headline: "A kill switch was set, and not by you", sentence: "In the last session: a safety latch was on: the loss limit for the day was on." });
      expect(v.needsYou[0]).toBe("Open Today and look at the kill switches.");
      expect(morningView(night({ night: running.night, latches: ["DAY", "UNPROTECTED"] })).verdict.headline).toBe("A safety latch is on: a position was left without a stop");
      // With no session running the order stays: all of it is of the night reported.
      expect(morningView(night({ latches: ["DAY"], stops: { read: "yes", events: [kill] } })).verdict.headline).toBe("A safety latch is on: the loss limit for the day is on");
    });
    describe("what a later day's rows say holds now has the headline over any fault of the last session", () => {
      const AT = "2027-02-10T15:00:00Z";
      const disarmed = { what: "disarm", by: "system", engine: null, code: "JOURNAL_FAILURE", at: AT } as const;
      const last: [string, Partial<MorningInput>][] = [["a loss limit of that day", { latches: ["DAY"] }], ["a disarm that ended", disarm({ ended: true })], ["the books", { books: { state: "read", day: "2027-02-09", result: "RECONCILE_MISMATCH", mismatches: 1, orphans: 0 } }]];
      const view = (over: Partial<MorningInput>) => morningView(night({ night: running.night, ...over }));
      it.each(last)("over %s", (_, over) => {
        const alone = view(over).verdict.headline.replace(/^In the last session: /, "");
        for (const [now, headline, todo] of [
          [disarmed, "The desk switched trading off by itself because its journal failed, and nothing has armed it since", "Open Today and find out why the desk switched trading off."],
          [{ what: "kill", by: "system", engine: null, code: null, at: AT }, "A kill switch was set, and it is still on", "Open Today and look at the kill switches."],
          [{ what: "kill", by: null, engine: null, code: null, at: AT }, "A kill switch was set, and it is still on", "Open Today and look at the kill switches."],
          [{ what: "latch", code: "DAY", at: AT }, "A safety latch is on: the loss limit for the day is on", "Open Today to see the latch and what it holds off."],
        ] as const) {
          const v = view({ ...over, now: [now] });
          expect(v.verdict).toMatchObject({ kind: "red", headline });
          expect(v.needsYou[0]).toBe(todo);
          // The fault of the last session is still told, as that, and so is when the one of now was made.
          expect(v.verdict.sentence).toMatch(new RegExp(`^In the last session: ${alone.replace(/[()]/g, ".")}`, "i"));
          expect(v.verdict.sentence).toContain("Now, and no part of this night: ");
        }
      });
      it("but the owner's own stop does not, and neither does it go before a fault that holds", () => {
        const own = { what: "disarm", by: "owner", engine: null, code: null, at: AT } as const;
        expect(view({ latches: ["DAY"], now: [own] }).verdict.headline).toMatch(/^In the last session: /);
        expect(view({ latches: ["DAY"], now: [own, disarmed] }).verdict.headline).toMatch(/^The desk switched trading off by itself/);
        expect(view({ latches: ["UNPROTECTED"], now: [disarmed] }).verdict.headline).toBe("A safety latch is on: a position was left without a stop");
      });
    });
    it("a latch that only an old row lists says that it is from an old report, and not that it is over", () => {
      const old = (code: string, runningNow: boolean) => morningView(night({ night: { ...SESSION, runningNow }, latches: [code], latchesLate: [code] })).verdict.headline;
      expect(old("WEEK", true)).toBe("By an old report, a safety latch is on: the loss limit for the week is on");
      expect(old("UNPROTECTED", false)).toBe("By an old report, a safety latch is on: a position was left without a stop");
      expect(old("ODD_CODE", true)).toBe("By an old report, a latch tripped (ODD_CODE)");
      // A day's limit is over whichever row lists it.
      expect(old("DAY", true)).toBe("In the last session: a safety latch was on: the loss limit for the day was on");
    });
    it("a loss limit that ended with its day asks to look at that session, not at a latch that is on", () => {
      const v = morningView(night({ night: running.night, latches: ["DAY"] }));
      expect(v.needsYou).toContain("Open Trades to see that session's losses: its loss limit ended with the day.");
      expect(v.needsYou.join(" ")).not.toContain("what it holds off");
    });
    it("a headline that is of the last session says so, and with no session running it does not need to", () => {
      const books = { state: "read" as const, day: "2027-02-09", result: "RECONCILE_MISMATCH", mismatches: 1, orphans: 0 };
      const head = (over: Partial<MorningInput>) => morningView(night({ night: running.night, ...over })).verdict.headline;
      expect(head({ books })).toBe("In the last session: the books do not match the broker");
      expect(head(disarm({ ended: true }))).toBe("In the last session: the desk switched trading off by itself because its journal failed");
      expect(head({ pageKnownLost: "yes", books: { state: "not_visible" } })).toBe("An alert to you is known to be lost");
      expect(morningView(night({ books })).verdict.headline).toBe("The books do not match the broker");
    });
  });

  it("an old row that says every stop is there does not say so of now", () => {
    const line = "Open Live: this page could not see whether every open position has a stop at the broker.";
    const needs = (withoutStop: number, fresh: Fact) => morningView(night({ night: { ...SESSION, runningNow: true }, account: { ...flat, positionsOpen: 1, withoutStop, fresh } })).needsYou;
    for (const fresh of ["no", "not_known"] as const) expect(needs(0, fresh)).toContain(line);
    expect(needs(0, "yes")).not.toContain(line);
    // One known to be missing is red, and is never hidden behind that line.
    expect(needs(1, "no")).not.toContain(line);
  });

  it("while a session runs, a stop count that is not known is said, and leads to Live", () => {
    const line = "Open Live: this page could not see whether every open position has a stop at the broker.";
    const needs = (runningNow: boolean, withoutStop: number | null) => morningView(night({ night: { ...SESSION, runningNow }, account: { ...flat, positionsOpen: 1, withoutStop } })).needsYou;
    expect(needs(true, null)).toContain(line);
    expect(needs(true, 0)).not.toContain(line);
    expect(needs(true, 1)).not.toContain(line);
    expect(needs(false, null)).not.toContain(line);
  });

  it("books that match say nothing of what is still held: a position open after the close is a problem", () => {
    const v = morningView(night({ account: { ...flat, positionsOpen: 1 } }));
    expect(row(v, "books").chip.word).toBe("Yes");
    expect(row(v, "closed").chip.word).toBe("No");
    expect(v.verdict.kind).toBe("red");
  });

  it("a night that worked with a stop of the owner's in it is never green, and never said to be as planned", () => {
    const standing: Stop = { what: "disarm", by: "owner", openingRow: false, standing: true };
    for (const [events, auto] of [[[{ ...standing, standing: false } as Stop], "off"], [[{ what: "kill", by: "owner", engine: null, standing: false } as Stop], "on"], [[standing], "on"], [[standing], "limits_differ"], [[standing], "suspended"], [[standing], "unreported"]] as const) {
      const v = morningView(night({ auto, stops: { read: "yes", events: [...events] } })).verdict;
      expect(v).toMatchObject({ kind: "own_stop", word: "Worked", headline: "Worked, with a stop of yours" });
      expect(v.sentence).toMatch(/^It armed and .* You (switched trading off|set a kill switch), and /);
      expect(JSON.stringify(v)).not.toMatch(/as planned/i);
    }
  });
  it("a night that worked with no stop of the owner's in it is green, whatever automatic arming says", () => {
    for (const auto of ["on", "off", "limits_differ", "suspended", "unreported", "not_known", "late"] as const)
      expect(morningView(night({ auto })).verdict).toMatchObject({ kind: "green", word: "Worked", headline: "Worked as planned" });
  });

  it("the disarm written when a journal is first made is nobody's decision, so not the owner's stop", () => {
    const opening: Stop = { what: "disarm", by: "owner", openingRow: true, standing: true };
    expect(kind({ stops: { read: "yes", events: [opening] } })).toBe("green");
    expect(kind({ armRecordInControl: { fact: "no", day: "2027-02-09" }, stops: { read: "yes", events: [opening] } })).toBe("amber");
    expect(kind({ night: WEEKEND, stops: { read: "yes", events: [opening] } })).toBe("closed");
  });

  it("the last backup's day is printed, and no rule looks at it", () => {
    for (const backupDay of [null, "2027-02-09", "2027-01-01"]) {
      expect(kind({ backupDay })).toBe("green");
      expect(kind({ backupDay, armRecordInControl: { fact: "no", day: "2027-02-09" } })).toBe("amber");
      expect(kind({ backupDay, pageKnownLost: "yes" })).toBe("red");
    }
    expect(morningView(night({ backupDay: "2027-02-09" })).backup).toContain("Tue, Feb 9");
    expect(morningView(night({ backupDay: null })).backup).toBeNull();
  });

  it("of alerts the page says only what it knows", () => {
    const said = morningView(night({ pageKnownLost: "no" })).pages;
    expect(said.chip.word).toBe("None known lost");
    for (const fact of ["yes", "no", "not_known", "not_visible"] as const) {
      const p = morningView(night({ pageKnownLost: fact })).pages;
      expect(`${p.chip.word} ${p.note}`).not.toMatch(/\bnone lost\b|\bno lost\b|\bno page (was|is) lost\b/i);
    }
  });

  describe("nothing open is only as good as the reading behind it", () => {
    it("is yes only from a fresh reading with execution's own check of its broker view ok", () => {
      const v = morningView(night());
      expect(row(v, "closed").chip.word).toBe("Yes");
    });
    it.each<[string, Partial<MorningInput["account"]>]>([
      ["an old reading", { fresh: "no" }],
      ["a reading of unknown age", { fresh: "not_known" }],
      ["a broker view execution's check does not vouch for", { brokerViewOk: "no" }],
      ["a broker view whose check is missing", { brokerViewOk: "not_known" }],
    ])("%s is last seen, not yes", (_name, over) => {
      const v = morningView(night({ account: { ...flat, ...over } }));
      expect(v.verdict.kind).toBe("not_known");
      expect(row(v, "closed").chip.word).toBe("Last seen");
      expect(row(v, "closed").note).toMatch(/nothing open/i);
    });
  });

  describe("while a session is running", () => {
    const running: Night = { kind: "session", day: "2027-02-09", runningNow: true };
    it("a position that is open and protected is not after the close: not red, and the night's end is not known", () => {
      const v = morningView(night({ night: running, account: { ...flat, positionsOpen: 1, workingOrders: 1 } }));
      expect(v.verdict.kind).toBe("not_known");
      expect(row(v, "closed").note).toMatch(/session is running now/);
    });
    it("a flat account now is not a yes for the night either", () => {
      expect(kind({ night: running })).toBe("not_known");
    });
  });
});

describe("with the books check and the bot's finish not visible, as today", () => {
  // One test for each kind of night: together they are over half a million combinations.
  it.each<[string, Night, string[]]>([
    ["a session", SESSION, ["not_known", "red"]],
    ["a session with a later one running", { ...SESSION, runningNow: true }, ["not_known", "red"]],
    ["a closed day", WEEKEND, ["closed", "not_known", "owner_off", "red"]],
    ["a closed day with a session running", { ...WEEKEND, runningNow: true }, ["not_known", "red"]],
    ["a night that is not known", { kind: "not_known" }, ["not_known", "red"]],
  ])("no combination of the other facts is green or amber: %s", (_name, nightOf, verdicts) => {
    const facts: Fact[] = ["yes", "no", "not_known", "not_visible"];
    const stops: MorningInput["stops"][] = [
      { read: "yes", events: [] },
      { read: "not_known", events: [] },
      { read: "yes", events: [{ what: "disarm", by: "owner", openingRow: true, standing: true }] },
      { read: "yes", events: [{ what: "disarm", by: "owner", openingRow: false, standing: true }] },
      { read: "yes", events: [{ what: "kill", by: "owner", engine: null, standing: true }] },
      { read: "yes", events: [{ what: "disarm", by: "system", code: "LATCH", since: null }] },
    ];
    const accounts: MorningInput["account"][] = [];
    for (const positionsOpen of [0, 1, null]) for (const workingOrders of [0, 1, null]) for (const fresh of facts) for (const brokerViewOk of facts) accounts.push({ positionsOpen, withoutStop: positionsOpen === null ? null : 0, workingOrders, fresh, brokerViewOk, openSeenBeforeClose: false });
    const seen = new Set<string>();
    let n = 0;
    for (const arm of facts)
      for (const s of stops)
        for (const account of accounts)
          for (const read of facts)
            for (const pageKnownLost of facts)
              for (const latches of [[], ["LATCH_SELL_REFUSED"]]) {
                const k = kind({ night: nightOf, armRecordInControl: { fact: arm, day: "2027-02-09" }, armTakenUp: { fact: "not_visible", day: null }, stops: s, account, trades: { read, count: read === "yes" ? 0 : null }, pageKnownLost, latches, books: { state: "not_visible" }, botFinished: { fact: "not_visible", day: null }, oneContractTest: "not_visible", backupDay: null });
                seen.add(k);
                n += 1;
              }
    expect(n).toBeGreaterThan(100_000);
    expect([...seen].sort()).toEqual(verdicts);
  });
});

describe("the night that is reported", () => {
  it("after the close, the session that has just ended", () => {
    expect(reportedNight(WEEK, at("2027-02-09T16:05:00-05:00"))).toEqual({ kind: "session", day: "2027-02-09", runningNow: false });
  });
  it("a half day is over at its own close", () => {
    expect(reportedNight(WEEK, at("2027-02-10T13:00:00-05:00"))).toEqual({ kind: "session", day: "2027-02-10", runningNow: false });
    expect(reportedNight(WEEK, at("2027-02-10T12:59:00-05:00"))).toEqual({ kind: "session", day: "2027-02-09", runningNow: true });
  });
  it("before the open, the day before", () => {
    expect(reportedNight(WEEK, at("2027-02-10T08:00:00-05:00"))).toEqual({ kind: "session", day: "2027-02-09", runningNow: false });
  });
  it("while a session runs, the last finished day, and it says a session is running", () => {
    expect(reportedNight(WEEK, at("2027-02-09T11:00:00-05:00"))).toEqual({ kind: "session", day: "2027-02-08", runningNow: true });
  });
  it("a Friday session is still the night reported when it is read just after its close", () => {
    expect(reportedNight(WEEK, at("2027-02-12T16:30:00-05:00"))).toEqual({ kind: "session", day: "2027-02-12", runningNow: false });
  });
  it("a weekend day is closed, and names the last session", () => {
    expect(reportedNight(WEEK, at("2027-02-13T10:00:00-05:00"))).toEqual({ kind: "closed", day: "2027-02-13", lastSession: "2027-02-12", runningNow: false });
    expect(reportedNight(WEEK, at("2027-02-14T18:00:00-05:00"))).toEqual({ kind: "closed", day: "2027-02-14", lastSession: "2027-02-12", runningNow: false });
  });
  it("a holiday is closed too, and the morning after it reports the holiday", () => {
    expect(reportedNight(WEEK, at("2027-02-15T12:00:00-05:00"))).toEqual({ kind: "closed", day: "2027-02-15", lastSession: "2027-02-12", runningNow: false });
    expect(reportedNight(WEEK, at("2027-02-16T08:00:00-05:00"))).toEqual({ kind: "closed", day: "2027-02-15", lastSession: "2027-02-12", runningNow: false });
    expect(reportedNight(WEEK, at("2027-02-16T10:00:00-05:00"))).toEqual({ kind: "closed", day: "2027-02-15", lastSession: "2027-02-12", runningNow: true });
  });
  it("a closed day whose last session is not in the calendar says so, never a guess", () => {
    expect(reportedNight([shut("2027-02-13"), shut("2027-02-14")], at("2027-02-14T10:00:00-05:00"))).toEqual({ kind: "closed", day: "2027-02-14", lastSession: null, runningNow: false });
  });
  it("is not known with no calendar, with today not in it, or with a day it cannot read", () => {
    expect(reportedNight([], at("2027-02-09T17:00:00-05:00"))).toEqual({ kind: "not_known" });
    expect(reportedNight(WEEK, at("2027-03-09T17:00:00-05:00"))).toEqual({ kind: "not_known" });
    const odd = [day("2027-02-09", "09:30:00", null)];
    expect(reportedNight(odd, at("2027-02-09T17:00:00-05:00"))).toEqual({ kind: "not_known" });
    // Before the open the day before is wanted, and it is not in the calendar.
    expect(reportedNight([day("2027-02-09")], at("2027-02-09T08:00:00-05:00"))).toEqual({ kind: "not_known" });
  });
});

describe("tonight", () => {
  it("the next session when it opens within a day", () => {
    expect(tonightOf(WEEK, at("2027-02-09T16:05:00-05:00"))).toEqual({ kind: "tonight", day: "2027-02-10", open: "2027-02-10T09:30:00-05:00", close: "2027-02-10T13:00:00-05:00", halfDay: true });
  });
  it("no session tonight before a weekend, with the next one named", () => {
    expect(tonightOf(WEEK, at("2027-02-12T16:05:00-05:00"))).toEqual({ kind: "none", next: { day: "2027-02-16", open: "2027-02-16T09:30:00-05:00", close: "2027-02-16T16:00:00-05:00", halfDay: false } });
  });
  it("a session that is running now", () => {
    expect(tonightOf(WEEK, at("2027-02-09T11:00:00-05:00"))).toEqual({ kind: "running", day: "2027-02-09", close: "2027-02-09T16:00:00-05:00" });
  });
  it("no session tonight and none in the calendar after it", () => {
    expect(tonightOf([shut("2027-02-13"), shut("2027-02-14")], at("2027-02-13T10:00:00-05:00"))).toEqual({ kind: "none", next: null });
  });
  it("is not known when the calendar does not reach tomorrow, or cannot be read", () => {
    expect(tonightOf([day("2027-02-09")], at("2027-02-09T16:05:00-05:00"))).toEqual({ kind: "not_known" });
    expect(tonightOf([], at("2027-02-09T16:05:00-05:00"))).toEqual({ kind: "not_known" });
    expect(tonightOf([day("2027-02-09"), day("2027-02-10", "09:30:00", null)], at("2027-02-09T16:05:00-05:00"))).toEqual({ kind: "not_known" });
  });
});

describe("a stop of the owner's beside automatic arming", () => {
  const disarm = (standing = true): Stop => ({ what: "disarm", by: "owner", openingRow: false, standing });
  const kill = (engine: string | null, standing = true): Stop => ({ what: "kill", by: "owner", engine, standing });
  type Auto = MorningInput["auto"];
  const AUTOS: Auto[] = ["on", "limits_differ", "off", "suspended", "unreported", "not_known", "late"];
  /** The api ends a yes at any stop: one that is in force beside a disarm was given after it. */
  const YES_IN_FORCE: Auto[] = ["on", "limits_differ", "suspended", "unreported"];
  const view = (auto: Auto, events: Stop[], over: Partial<MorningInput> = {}) => morningView(night({ auto, stops: { read: "yes", events }, ...over }));
  const UNREAD = { books: { state: "not_visible" } as const };
  /** The two verdicts that speak of the owner's stop: the night read whole, and one that could not be. */
  const both = (auto: Auto, events: Stop[]) => [{}, UNREAD].map((over) => view(auto, events, over).verdict.sentence);
  const NIGHTS: Partial<MorningInput>[] = [{}, { night: WEEKEND }, UNREAD, { latches: ["DAY"] }, { armRecordInControl: { fact: "no", day: "2027-02-09" } }, { armRecordInControl: { fact: "no", day: "2027-02-09" }, auto: "off" }];

  it("a stop that is lifted, or that a newer yes replaced, is not said to hold by badge or headline, on any night", () => {
    const spent: [Auto, Stop[]][] = [
      ...AUTOS.flatMap((auto): [Auto, Stop[]][] => [[auto, [kill(null, false)]], [auto, [kill("gap_hunter", false)]], [auto, [disarm(false)]]]),
      ...YES_IN_FORCE.flatMap((auto): [Auto, Stop[]][] => [[auto, [disarm()]], [auto, [disarm(), kill(null, false)]]]),
    ];
    for (const over of NIGHTS)
      for (const [auto, events] of spent) {
        const [v, plain] = [view(auto, events, { ...over, auto }), view(auto, [], { ...over, auto })];
        // The one thing it changes: a night that would be green is not, and is not said to be as planned.
        const without = plain.verdict.kind === "green" ? { ...plain.verdict, kind: "own_stop", headline: "Worked, with a stop of yours" } : plain.verdict;
        expect({ ...v.verdict, sentence: "" }, JSON.stringify([over, auto, events])).toEqual({ ...without, sentence: "" });
        expect(v.verdict.word).not.toMatch(/by you/);
        expect(v.verdict.sentence).not.toMatch(/still o|no trade until/);
      }
  });
  it("such a stop is still told of, with what became of it", () => {
    expect(view("on", [kill(null, false)], { night: WEEKEND }).verdict.sentence).toMatch(/You set a kill switch, and that stop is no longer on\. Automatic arming is on, so the desk may arm itself\./);
    expect(view("on", [disarm()], { night: WEEKEND }).verdict.sentence).toMatch(/You switched trading off, and you have given a new yes since\. Automatic arming is on, so the desk may arm itself\./);
    for (const s of both("off", [disarm(false)])) expect(s).toMatch(/You switched trading off, and that stop is no longer on\. Automatic arming is off/);
  });
  it("a disarm, a new yes and then a suspension: only the suspension holds", () => {
    for (const s of both("suspended", [disarm()])) {
      expect(s).toMatch(/you have given a new yes since\. Automatic arming is suspended/);
      expect(s).not.toMatch(/still on|still off|no trade/);
    }
  });
  it("a stop in force is the verdict of the night, and is not mixed with one that is over", () => {
    for (const auto of AUTOS) expect(view(auto, [kill("gap_hunter"), disarm(false)]).verdict).toMatchObject({ kind: "owner_off", headline: "You set the kill switch of Gap Hunter" });
    expect(view("on", [kill("gap_hunter"), disarm()]).verdict.headline).toBe("You set the kill switch of Gap Hunter");
  });
  it("the badge says off by you only while the stop is known to hold", () => {
    expect(view("off", [disarm()]).verdict.word).toBe("Off by you");
    for (const auto of ["not_known", "late"] as const) expect(view(auto, [disarm()]).verdict.word).toBe("Stopped by you");
    for (const auto of AUTOS) expect(view(auto, [kill(null)]).verdict.word).toBe("Off by you");
  });
  it("a disarm, and automatic arming that could not be read or is of an old answer: no promise that the desk stays off", () => {
    for (const [auto, words] of [["not_known", /could not read whether automatic arming is on/], ["late", /When last read, automatic arming was on\. That answer is late, or of no known age/]] as const)
      for (const s of both(auto, [disarm()])) {
        expect(s).not.toMatch(/no trade|still off/);
        expect(s).toMatch(words);
        expect(s).toMatch(/do not count on it being off/);
      }
  });
  it("the yes in force is said as the Switch page says it: other limits, and no report", () => {
    for (const s of both("limits_differ", [disarm()])) expect(s).toContain(LIMITS_DIFFER_WORDS);
    for (const s of both("unreported", [disarm()])) expect(s).toMatch(/your yes stands, but the order service has not reported: the desk may still arm itself/i);
  });
  describe("a yes the order service has not answered, and one it still calls suspended", () => {
    const NEW: Auto[] = ["unanswered", "still_suspended"];
    const NOTE = {
      unanswered: " Your yes is in, but the order service has not answered it yet: the desk may still arm itself.",
      still_suspended: " Automatic arming still says suspended after your yes: the Switch page says when to look again.",
    } as const;
    it("beside a disarm of the owner's: the yes counts as given since, with what is known of it and no promise that the desk stays off", () => {
      for (const auto of ["unanswered", "still_suspended"] as const)
        for (const s of both(auto, [disarm()])) {
          expect(s, auto).toContain(`and you have given a new yes since.${NOTE[auto]}`);
          expect(s).not.toMatch(/arming is on|arming is off|still off|no trade until|undefined/);
        }
    });
    it("beside a kill of his that still holds, it is said all the same", () => {
      for (const auto of ["unanswered", "still_suspended"] as const)
        for (const s of both(auto, [kill("gap_hunter")])) {
          expect(s, auto).toContain(NOTE[auto].trim());
          expect(s).not.toMatch(/arming is on|arming is off|undefined/);
        }
    });
    it("an old answer says what it said", () => {
      const said = { unanswered: "When last read, your yes was in, and the order service had not answered it. That answer is late, or of no known age: do not count on it being off.", still_suspended: "When last read, automatic arming still said suspended after your yes. That answer is late, or of no known age: do not count on it being off." } as const;
      for (const arming of ["unanswered", "still_suspended"] as const) expect(view("late", [disarm()], { autoSaid: { arming, granted: true } }).verdict.sentence).toContain(said[arming]);
    });
    it("no new yes is asked for a yes that is not answered yet; one still called suspended is sent to the Switch page, the cause first", () => {
      for (const over of NIGHTS) {
        expect(view("unanswered", [], { ...over, auto: "unanswered" }).needsYou.filter((x) => /yes/i.test(x)), JSON.stringify(over)).toEqual([]);
        expect(view("late", [], { ...over, auto: "late", autoSaid: { arming: "unanswered", granted: true } }).needsYou.filter((x) => /yes/i.test(x))).toEqual([]);
        expect(view("still_suspended", [], { ...over, auto: "still_suspended" }).needsYou.filter((x) => /yes/i.test(x))).toEqual([
          "Automatic arming still says suspended after your yes. Open Switch in a few minutes. If it still says so 4 minutes after the yes, its cause must be fixed first. Then give a new yes there.",
        ]);
        expect(view("late", [], { ...over, auto: "late", autoSaid: { arming: "still_suspended", granted: true } }).needsYou.filter((x) => /yes/i.test(x))).toEqual([
          "When last read, automatic arming still said suspended after your yes. Open Switch to see what is so now. If it still is, its cause must be fixed first. Then give a new yes there.",
        ]);
      }
    });
    it("they change the verdict and what is asked at most, and with no stop of the owner's no verdict", () => {
      for (const over of NIGHTS)
        for (const auto of NEW) {
          expect(view(auto, [], { ...over, auto }).verdict, `${auto} ${JSON.stringify(over)}`).toEqual(view("off", [], { ...over, auto: "off" }).verdict);
          for (const events of [[], [disarm()], [kill("gap_hunter")], [kill(null, false)]]) {
            const rest = (a: Auto) => ({ ...view(a, events, { ...over, auto: a }), verdict: null, needsYou: null, needsNote: null });
            expect(rest(auto)).toEqual(rest("off"));
          }
        }
    });
    it("no words ask for a new yes without saying before it that a cause is to be fixed, and none says undefined", () => {
      for (const over of [...NIGHTS, { oneContractTest: "failed" } as const, { latches: ["DAY"] }])
        for (const events of [[], [disarm()], [kill(null)], [disarm(false)], [kill("gap_hunter")]])
          for (const auto of [...NEW, "late"] as const)
            for (const arming of NEW as ("unanswered" | "still_suspended")[]) {
              const v = view(auto, events, { ...over, auto, ...(auto === "late" ? { autoSaid: { arming, granted: true } } : {}) });
              for (const text of [v.verdict.sentence, ...v.needsYou]) {
                expect(text).not.toMatch(/undefined/);
                for (const m of text.matchAll(/takes a new yes|give a new yes|give it again/gi)) expect(text.slice(0, m.index), text).toMatch(/cause (is|must be) fixed/);
              }
            }
    });
  });
  it("only an answer that says so makes it off", () => {
    for (const auto of AUTOS) for (const events of [[disarm()], [kill(null)], [kill(null, false)]]) for (const s of both(auto, events)) expect(/arming is off/.test(s), `${auto}: ${s}`).toBe(auto === "off");
  });
  it("automatic arming off: a stop that is lifted, or was, does not bring it back, and what does is said", () => {
    for (const events of [[disarm()], [kill(null)], [kill("gap_hunter")], [kill(null, false)]]) for (const s of both("off", events)) expect(s).toMatch(/Automatic arming is off\..*its cause must be fixed first.*new yes on the Switch page/);
  });
  it("a kill in force blocks trading whatever automatic arming says, and stays said so", () => {
    for (const auto of AUTOS) {
      expect(both(auto, [kill(null)])[0]).toMatch(/the desk opens no trade until you lift it/);
      expect(both(auto, [kill(null), disarm()])[0]).toMatch(/the desk opens no trade until you lift it/);
      expect(both(auto, [kill("gap_hunter")])[0]).toMatch(/Gap Hunter opens no trade until you lift it/);
    }
  });
  it("beside a kill in force it is never said that the desk may arm itself, whatever the two reads say", () => {
    for (const auto of AUTOS) for (const events of [[kill(null)], [kill(null), disarm()], [kill("gap_hunter")]]) for (const s of both(auto, events)) expect(s).not.toMatch(/arm itself/);
  });
  it("the desk's own older stop is never said to be still off: an automatic arming may end it", () => {
    const old: Stop = { what: "disarm", by: "system", code: "JOURNAL_FAILURE", since: "2027-02-03" };
    for (const auto of AUTOS) {
      const { kind, headline } = view(auto, [old]).verdict;
      expect(kind).toBe("red");
      expect(headline).toMatch(/on Wed, Feb 3/);
      expect(headline).not.toMatch(/still off/);
    }
  });
  it("a new yes is said to have been given only when the answer says that one stands", () => {
    for (const granted of [false, null]) {
      const over = { autoSaid: { arming: "suspended", granted } } as const;
      for (const nightOf of [{}, UNREAD, { night: WEEKEND }]) {
        const { word, sentence } = view("suspended", [disarm()], { ...over, ...nightOf }).verdict;
        expect(sentence).not.toMatch(/new yes since|still off|no trade until/);
        expect(sentence).toMatch(/Automatic arming is suspended/);
        if (!("books" in nightOf)) expect(word).toBe("Stopped by you");
      }
    }
    // An old answer may be from before the stop: its yes is not one given since.
    for (const s of both("late", [disarm()])) expect(s).not.toMatch(/new yes since/);
  });
  it("an old answer says what it said, as of when it was last read", () => {
    const said = { on: /was on/, off: /was off/, suspended: /was suspended/, limits_differ: /other limits than the server held/, unreported: /your yes stood, and the order service had not reported/ } as const;
    for (const [arming, words] of Object.entries(said)) {
      const s = view("late", [disarm()], { autoSaid: { arming: arming as keyof typeof said, granted: true } }).verdict.sentence;
      expect(s).toMatch(/When last read, /);
      expect(s).toMatch(words);
      expect(s).toMatch(/do not count on it being off/);
    }
  });
  it("automatic arming changes the verdict and what is asked at most: the rows, the one-contract test, the alerts and the backup stay", () => {
    for (const over of NIGHTS)
      for (const events of [[], [disarm()], [kill("gap_hunter")], [kill(null, false)]]) {
        const rest = (auto: Auto) => ({ ...view(auto, events, { ...over, auto }), verdict: null, needsYou: null, needsNote: null });
        for (const auto of AUTOS) expect(rest(auto), `${auto} ${JSON.stringify([over, events])}`).toEqual(rest("off"));
      }
  });
  it("with no stop of the owner's it changes no verdict", () => {
    for (const over of NIGHTS) for (const auto of AUTOS) expect(view(auto, [], { ...over, auto }).verdict).toEqual(view("off", [], { ...over, auto: "off" }).verdict);
  });
  it("a new yes is asked for when it is suspended or was given for other limits, on every night, and for nothing else", () => {
    for (const over of NIGHTS)
      for (const auto of AUTOS) {
        const { needsYou } = view(auto, [], { ...over, auto });
        const asked = needsYou.filter((x) => /new yes/.test(x));
        expect(asked, `${auto} ${JSON.stringify(over)}`).toHaveLength(auto === "suspended" || auto === "limits_differ" ? 1 : 0);
        // An old answer that said so still asks, as of when it was read.
        for (const arming of ["on", "off", "suspended", "limits_differ", "unreported"] as const) {
          const late = view("late", [], { ...over, auto: "late", autoSaid: { arming, granted: true } }).needsYou.filter((x) => /new yes/.test(x));
          expect(late, `late ${arming}`).toHaveLength(arming === "suspended" || arming === "limits_differ" ? 1 : 0);
          const WAS = {
            suspended: "When last read, automatic arming was suspended. Open Switch to see what is so now. If it still is, its cause must be fixed first. Then give a new yes there.",
            limits_differ: "When last read, your yes was for other limits than the server held. Open Switch to see what is so now. If a fault stopped the desk, its cause must be fixed first. Then, if the limits still differ, give a new yes there.",
          };
          if (arming === "suspended" || arming === "limits_differ") expect(late).toEqual([WAS[arming]]);
        }
      }
    expect(view("suspended", []).needsYou.join()).toMatch(/suspended\. Open Switch to see why.*once the cause is fixed.*new yes/);
    expect(view("limits_differ", []).needsYou.join()).toMatch(/other limits than the server holds now.*its cause must be fixed first.*new yes on the Switch page/);
  });
  it("no words of the page ask for a new yes without saying before it that a cause is to be fixed", () => {
    let asked = 0;
    for (const over of [...NIGHTS, { oneContractTest: "failed" } as const, { latches: ["DAY"] }])
      for (const events of [[], [disarm()], [kill(null)], [disarm(false)]])
        for (const auto of AUTOS)
          for (const arming of ["on", "off", "suspended", "limits_differ", "unreported"] as const) {
            const v = view(auto, events, { ...over, auto, ...(auto === "late" ? { autoSaid: { arming, granted: true } } : {}) });
            for (const text of [v.verdict.sentence, ...v.needsYou])
              for (const m of text.matchAll(/takes a new yes|give a new yes|give it again/gi)) {
                asked += 1;
                expect(text.slice(0, m.index), text).toMatch(/cause (is|must be) fixed/);
              }
          }
    expect(asked).toBeGreaterThan(50);
  });
  it("a night that did not arm beside the owner's own stop does not ask him for a reason he may be himself", () => {
    const no = { armRecordInControl: { fact: "no", day: "2027-02-09" } } as const;
    expect(view("on", [kill(null, false)], no).needsYou.join()).toMatch(/unless your own stop is the reason/);
    // One that still holds is reason enough: said, and not asked.
    expect(view("off", [disarm()], no)).toMatchObject({ verdict: { kind: "owner_off", sentence: expect.stringContaining("The session did not arm.") }, needsYou: [] });
    expect(view("on", [], no).needsYou.join()).not.toMatch(/your own stop/);
  });
});

describe("a stop of the owner's hides nothing else", () => {
  const STOPS: Stop[][] = [
    [{ what: "disarm", by: "owner", openingRow: false, standing: true }],
    [{ what: "disarm", by: "owner", openingRow: false, standing: false }],
    [{ what: "kill", by: "owner", engine: null, standing: true }],
    [{ what: "kill", by: "owner", engine: "gap_hunter", standing: true }],
    [{ what: "kill", by: "owner", engine: null, standing: false }],
  ];
  const LAST = "2027-02-12";
  const FRIDAY = { armRecordInControl: { fact: "yes" as Fact, day: LAST }, armTakenUp: { fact: "yes" as Fact, day: LAST }, botFinished: { fact: "yes" as Fact, day: LAST }, books: { state: "read" as const, day: LAST, result: "OK", mismatches: 0, orphans: 0 } };
  const of = (d: string) => ({ fact: "no" as Fact, day: d });
  /** What went wrong, the words that must be somewhere in the verdict, and whether it asks something of the owner. */
  const wrong = (d: string): [string, Partial<MorningInput>, RegExp, RegExp | null][] => [
    ["the bot did not finish", { botFinished: of(d) }, /bot did not run to its finish/i, /why the bot stopped before its finish/],
    ["orders left working", { account: { ...flat, workingOrders: 2 } }, /orders are still working after the close/i, /2 orders still working/],
    ["no arming on record", { armRecordInControl: of(d) }, /did not arm|no arming is on record/i, null],
    ["an arming not taken up", { armTakenUp: of(d) }, /did not arm|not taken up/i, null],
    ["a latch", { latches: ["DAY"] }, /latch/i, /see the latch/],
    ["books that differ", { books: { state: "read", day: d, result: "RECONCILE_MISMATCH", mismatches: 1, orphans: 0 } }, /books do not match/i, /Compare the books/],
    ["the desk's own stop", { stops: { read: "yes", events: [{ what: "disarm", by: "system", code: "LATCH", since: null }] } }, /switched trading off by itself/i, /why the desk switched trading off/],
    ["an alert lost", { pageKnownLost: "yes" }, /known to be lost/i, /alerts reach you/],
    ["a failed one-contract test", { oneContractTest: "failed" }, /./, /one-contract test failed: its cause must be found and fixed before the next session, and before the desk is switched on again/],
  ];
  const nights: [string, string, Partial<MorningInput>][] = [
    ["a session", "2027-02-09", {}],
    ["a session not read whole", "2027-02-09", { trades: { read: "not_known", count: null } }],
    ["the weekend", LAST, { night: WEEKEND, ...FRIDAY }],
    ["the weekend, not read whole", LAST, { night: WEEKEND, ...FRIDAY, trades: { read: "not_known", count: null } }],
  ];
  for (const [name, d, base] of nights)
    it(`on ${name}, what went wrong is said and asked for with a stop as without one`, () => {
      for (const [what, over, words, asks] of wrong(d))
        for (const events of [[], ...STOPS])
          for (const auto of ["on", "off", "late"] as const) {
            const all = { ...base, ...over };
            const v = morningView(night({ ...all, auto, stops: { read: "yes", events: [...events, ...(all.stops?.events ?? [])] } }));
            const id = JSON.stringify([what, events, auto, v.verdict]);
            expect(`${v.verdict.headline}. ${v.verdict.sentence}`, id).toMatch(words);
            if (asks) expect(v.needsYou.join(" "), id).toMatch(asks);
            // And the stop itself is still told of, unless a fault is the verdict.
            if (events.length > 0 && v.verdict.kind !== "red") expect(`${v.verdict.headline}. ${v.verdict.sentence}`, id).toMatch(/You (switched trading off|set)/);
          }
    });
  it("a session on which something is to be checked is one to check, whether or not the stop is still on", () => {
    for (const events of STOPS) expect(morningView(night({ botFinished: of("2027-02-09"), stops: { read: "yes", events } })).verdict).toMatchObject({ kind: "amber", word: "Check", headline: "The bot did not run to its finish" });
  });
  it("a session with several things to check names the first and lists the others after it, then the stop", () => {
    const v = morningView(night({ armRecordInControl: of("2027-02-09"), botFinished: of("2027-02-09"), account: { ...flat, workingOrders: 1 }, stops: { read: "yes", events: [STOPS[1]![0]!] } }));
    expect(v.verdict).toEqual({ kind: "amber", word: "Check", headline: "It did not arm", sentence: "No position is open and the books match the broker. Also: the bot did not run to its finish; orders are still working after the close. You switched trading off, and that stop is no longer on. Automatic arming is off. If a fault stopped the desk, its cause must be fixed first. Then it takes a new yes on the Switch page." });
    expect(v.needsYou).toHaveLength(3);
  });
});

describe("an engine's own loss limit, once its day is over", () => {
  const GONE = " This page can no longer see whether an engine reached its own loss limit that day.";
  it("a night that worked is then not green: the neutral word, and one sentence that says why", () => {
    const seen = morningView(night());
    const gone = morningView(night({ engineLimitSeen: false }));
    expect(gone.verdict).toEqual({ kind: "unseen", word: "Worked", headline: "Worked, as far as this page can still see", sentence: `${seen.verdict.sentence}${GONE}` });
    expect({ ...gone, verdict: seen.verdict }).toEqual(seen);
  });
  it("beside a stop of his that is over it is said too, and every other verdict stays as it was", () => {
    const over: Partial<MorningInput> = { stops: { read: "yes", events: [{ what: "disarm", by: "owner", openingRow: false, standing: false }] } };
    expect(morningView(night({ ...over, engineLimitSeen: false })).verdict).toEqual({ ...morningView(night(over)).verdict, sentence: `${morningView(night(over)).verdict.sentence}${GONE}` });
    for (const x of [{ pageKnownLost: "yes" }, { books: { state: "not_visible" } }, { botFinished: { fact: "no", day: "2027-02-09" } }, { night: WEEKEND }, { armRecordInControl: { fact: "no", day: "2027-02-09" } }] as Partial<MorningInput>[]) expect(morningView(night({ ...x, engineLimitSeen: false }))).toEqual(morningView(night(x)));
  });
});

describe("what is so now, of a day after the night reported", () => {
  const AT = "2027-02-10T13:00:00Z";
  const T = "on Thu, Feb 11, 00:00 Sydney (Wed, Feb 10, 08:00 New York)";
  const cases: [string, NonNullable<MorningInput["now"]>[number], string, string | null][] = [
    ["the desk's own disarm", { what: "disarm", by: "system", engine: null, code: "LATCH", at: AT }, `the desk switched trading off by itself because a safety latch tripped ${T}, and nothing has armed it since.`, "Open Today and find out why the desk switched trading off."],
    ["one with no code", { what: "disarm", by: "system", engine: null, code: null, at: AT }, `the desk switched trading off by itself ${T}, and nothing has armed it since.`, "Open Today and find out why the desk switched trading off."],
    ["his disarm", { what: "disarm", by: "owner", engine: null, code: null, at: AT }, `you switched trading off ${T}, and nothing has armed it since.`, null],
    ["his kill", { what: "kill", by: "owner", engine: "gap_hunter", code: null, at: AT }, `you set the kill switch of Gap Hunter ${T}, and it is still on.`, null],
    ["a kill by a name not known", { what: "kill", by: null, engine: null, code: null, at: AT }, `a kill switch was set ${T}, and it is still on.`, "Open Today and look at the kill switches."],
    ["a loss limit", { what: "latch", code: "DAY", at: AT }, `a safety latch is on: the loss limit for the day is on, as read ${T}.`, "Open Today to see the latch and what it holds off."],
  ];
  it.each(cases)("%s is told beside the night with its time, and the night's word and colour stay", (_name, now, words, todo) => {
    for (const x of [{}, { pageKnownLost: "yes" }, { books: { state: "not_visible" } }, { night: WEEKEND }] as Partial<MorningInput>[]) {
      const plain = morningView(night(x));
      const v = morningView(night({ ...x, now: [now] }));
      expect(v.verdict).toEqual({ ...plain.verdict, sentence: `${plain.verdict.sentence} Now, and no part of this night: ${words}` });
      expect(v.needsYou).toEqual([...plain.needsYou, ...(todo === null ? [] : [todo])]);
    }
  });
});

describe("a page left open", () => {
  it("its headline does not go on saying now", () => {
    const v = morningView(night({ night: { ...SESSION, runningNow: true }, account: { ...flat, positionsOpen: 1, withoutStop: 1 } })).verdict;
    expect(v.headline).toBe("1 position without a stop at the broker now");
    expect(lateHeadline(v)).toBe("1 position without a stop at the broker when last read");
    expect(lateHeadline(morningView(night()).verdict)).toBe("Worked as planned");
  });
  it("its sentence is said as of when it was read, and that it may no longer hold", () => {
    const v = morningView(night({ stops: { read: "yes", events: [{ what: "disarm", by: "owner", openingRow: false, standing: true }] } })).verdict;
    expect(v.sentence).toMatch(/^Your stop is not a fault\. It is still on/);
    expect(lateSentence(v)).toMatch(/^When last read: your stop is not a fault\. .*This may no longer hold\.$/);
    expect(lateSentence(morningView(night()).verdict)).toMatch(/^When last read: it armed and /);
    // Several faults: the sentence of the verdict goes on from its headline.
    expect(lateSentence(morningView(night({ latches: ["DAY"], pageKnownLost: "yes" })).verdict)).toMatch(/^When last read, also: an alert to you is known to be lost\. This may no longer hold\.$/);
  });
});
