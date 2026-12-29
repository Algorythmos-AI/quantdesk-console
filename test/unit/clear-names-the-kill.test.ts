import { describe, expect, it } from "vitest";
import { clearRefusal, killOnFileWords } from "@/lib/clear-seen";
import { CLEAR_RACE_WORDS, describeOutcome } from "@/lib/control-form";
import { parseControlState } from "@/lib/reads";
import type { KillOnFile } from "@/lib/types";
import { buildFixtures } from "../fixtures/data";

const kill = (state: number, n: number): KillOnFile => ({ state, id: n.toString(16).padStart(32, "0"), unreadable: false, actor: "owner", reason_code: "OWNER", ts: "2026-12-01T15:00:00+00:00" });
const none: KillOnFile = { state: null, id: "none", unreadable: false, actor: null, reason_code: null, ts: null };

describe("a clear names the kill that was shown", () => {
  it("is sent while that very kill is there, and not once another is, the same level again included", () => {
    expect(clearRefusal(kill(1, 1), kill(1, 1))).toBeNull();
    expect(clearRefusal(kill(1, 1), kill(1, 2))).toBe("changed");
    expect(clearRefusal(kill(1, 1), { ...kill(3, 1) })).toBe("changed");
    expect(clearRefusal(kill(1, 1), none)).toBe("changed");
    expect(clearRefusal(none, kill(1, 1))).toBe("changed");
  });
  it("is not sent when there is no kill to name", () => {
    expect(clearRefusal(null, null)).toBe("not_known");
    expect(clearRefusal(null, kill(1, 1))).toBe("not_known");
    expect(clearRefusal({ ...kill(1, 1), id: null, unreadable: true }, null)).toBe("not_known");
  });
  it("still names what was shown when a later read failed: the api compares", () => {
    expect(clearRefusal(kill(1, 1), null)).toBeNull();
  });
  it("says which kill it is", () => {
    expect(killOnFileWords(kill(3, 1))).toMatch(/^Kill 3, set by owner at .+, reason OWNER\.$/);
    expect(killOnFileWords(none)).toContain("No kill is set here");
    expect(killOnFileWords({ ...kill(1, 1), unreadable: true })).toContain("cannot be read");
  });
});

describe("the kill files in the control state", () => {
  const doc = () => structuredClone(buildFixtures(Date.now()).control) as Record<string, unknown>;
  const files = { root: kill(3, 7), engines: { gap_hunter: none, options_clone: kill(1, 8) } };
  it("are read by where they apply", () => {
    expect(parseControlState({ ...doc(), kill_files: files })!.killsOnFile).toEqual({ root: files.root, ...files.engines });
  });
  it("are not known from an api that does not send them, or sends something else; the state itself is still read", () => {
    for (const bad of [undefined, null, [], { root: files.root }, { ...files, root: { ...files.root, id: "x" } }, { ...files, root: { ...files.root, state: 4 } }]) {
      const read = parseControlState({ ...doc(), kill_files: bad });
      expect(read).not.toBeNull();
      expect(read!.killsOnFile).toBeNull();
    }
  });
});

describe("no kill file, and yet a kill in force: something in the folder that is no kill file", () => {
  const read = (root: { state: number | null; unreadable: boolean }) => {
    const doc = structuredClone(buildFixtures(Date.now()).control) as unknown as { kill: { root: object } };
    doc.kill.root = root;
    return parseControlState({ ...doc, kill_files: { root: none, engines: { gap_hunter: none, options_clone: kill(1, 8) } } })!.killsOnFile!;
  };
  it("is not called no kill, for every engine and for one", () => {
    const k = read({ state: 1, unreadable: true });
    for (const where of ["root", "gap_hunter"]) {
      expect(killOnFileWords(k[where]!)).not.toContain("No kill is set here");
      expect(killOnFileWords(k[where]!)).toContain("a kill is in force");
    }
    expect(killOnFileWords(k.options_clone!)).toMatch(/^Kill 1, set by owner/);
  });
  it("is called no kill when the kill line has none either", () => {
    expect(killOnFileWords(read({ state: null, unreadable: false }).root!)).toBe("No kill is set here: clearing changes nothing.");
  });
});

describe("a kill that crossed a clear", () => {
  it("is not said to be off again: a clear takes off only the kill it showed", () => {
    expect(CLEAR_RACE_WORDS).not.toMatch(/off again|took the clear second/);
    expect(CLEAR_RACE_WORDS).toContain("only the kill its page showed");
    expect(CLEAR_RACE_WORDS).toContain("check the kill line");
  });
});

describe("the answer to a clear that was not taken", () => {
  const say = (codes: string[], error = "KILL_CLEAR_REFUSED") => describeOutcome("kill_clear", 422, { error, codes });
  it("names the kill now in force, asks to look again, and says what became of the code", () => {
    const early = say(["KILL_CHANGED", "KILL_3_IN_FORCE"]);
    expect(early).toMatchObject({ tone: "bad", headline: "Not cleared: look again" });
    expect(early.detail).toContain("In force now: kill 3.");
    expect(early.detail).toContain("The one-time code was not used.");
    expect(say(["KILL_CHANGED", "STEP_UP_SPENT", "KILL_3_IN_FORCE"]).detail).toContain("The one-time code was used");
    expect(say(["STOP_SINCE_REQUEST"]).detail).toContain("A stop came in");
  });
  it("does not speak of another kill when the one that was shown is gone and none is in force", () => {
    const gone = say(["KILL_CHANGED", "NO_KILL_IN_FORCE"]);
    expect(gone.headline).toBe("Not cleared: look again");
    expect(gone.detail).toContain("The kill this page showed is gone, and none is in force now.");
    expect(gone.detail).not.toMatch(/another kill|left in place/i);
    expect(gone.detail).toContain("The one-time code was not used.");
  });
  it("says that a page which cannot name the kill must be loaded anew", () => {
    expect(say(["KILL_NOT_NAMED"], "KILL_NOT_NAMED").detail).toContain("Load the page anew");
  });
});
