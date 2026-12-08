import { describe, expect, it } from "vitest";
import { armExpiry, pickAccount, CONTROL_CALL_HEADERS, describeOutcome, killBody } from "@/lib/control-form";

describe("the account a control call names", () => {
  it("keeps the chosen account while it is listed", () => {
    expect(pickAccount("b", ["a", "b"])).toBe("b");
  });
  it("uses the first listed account when the list arrived after the choice was made", () => {
    expect(pickAccount("", ["live-main"])).toBe("live-main");
  });
  it("drops a choice the list no longer carries", () => {
    expect(pickAccount("gone", ["a"])).toBe("a");
  });
  it("names no account when none is known", () => {
    expect(pickAccount("", [])).toBe("");
    expect(pickAccount("a", [])).toBe("");
  });
});

describe("when an arming ends", () => {
  it("counts the hours from the moment it is sent", () => {
    expect(armExpiry(Date.UTC(2026, 0, 5, 14, 0, 0), 4)).toBe("2026-01-05T18:00:00.000Z");
    expect(armExpiry(Date.UTC(2026, 0, 5, 14, 0, 30), 0.5)).toBe("2026-01-05T14:30:30.000Z");
  });
  it("is empty when the hours are not a number", () => {
    expect(armExpiry(0, NaN)).toBe("");
  });
});

describe("what the control bar and the last-resort screen share", () => {
  it("a kill names the root file, or one engine's", () => {
    expect(killBody("root", 2, "OWNER")).toEqual({ scope: "root", state: 2, reason_code: "OWNER" });
    expect(killBody("options_clone", 3, "DAY_END")).toEqual({ scope: "engine", engine: "options_clone", state: 3, reason_code: "DAY_END" });
  });
  it("a kill's answer is said as audited, as not audited, as refused, or as not confirmed", () => {
    expect(describeOutcome("kill", 200, { audit: { seq: 7 } })).toMatchObject({ tone: "good", headline: "Done and audited" });
    expect(describeOutcome("kill", 200, { audit: null })).toMatchObject({ tone: "warn", headline: "Took effect, not audited" });
    expect(describeOutcome("kill", 403, { codes: ["BAD_ORIGIN"] })).toMatchObject({ tone: "bad", headline: "Refused", detail: "Nothing changed. Codes: BAD_ORIGIN." });
    expect(describeOutcome("kill", 502, null)).toMatchObject({ tone: "bad", headline: "Not confirmed" });
  });
  it("the calls carry the console's own mark and nothing else", () => {
    expect(CONTROL_CALL_HEADERS).toEqual({ "content-type": "application/json", "x-qd-console": "1" });
  });
});
