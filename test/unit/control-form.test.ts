import { describe, expect, it } from "vitest";
import { armExpiry, pickAccount } from "@/lib/control-form";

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
