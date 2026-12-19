import { describe, expect, it } from "vitest";
import { describeOutcome } from "@/lib/control-form";
import { deskEnv, envByAccount } from "@/lib/desk-env";
import { envWords, snapshotEnv } from "@/lib/schemas";

// D-032: the environment comes only from the snapshot's `env` (quantdesk/snapshot@2), never from a setting. A snapshot
// without it (an old execution's @1), with another word, or one that fails its contract is "Environment unknown",
// never live (rule 7).
describe("the snapshot's environment (D-032)", () => {
  it("reads exactly the two words of snapshot@2", () => {
    expect(snapshotEnv({ env: "paper" })).toBe("paper");
    expect(snapshotEnv({ env: "live" })).toBe("live");
  });
  it("is unknown, never live, when env is missing, another word, another case or not a string", () => {
    for (const v of [{}, { env: null }, { env: "" }, { env: "Paper" }, { env: "LIVE" }, { env: "sandbox" }, { env: 1 }, null, undefined, "paper"]) {
      expect(snapshotEnv(v)).toBe("unknown");
    }
  });
  it("words each state, and a late one says so beside its word", () => {
    expect(envWords("paper", false)).toBe("PAPER");
    expect(envWords("live", false)).toBe("LIVE");
    expect(envWords("unknown", false)).toBe("Environment unknown");
    expect(envWords("paper", true)).toBe("PAPER, late");
    expect(envWords("unknown", true)).toBe("Environment unknown");
  });
});

describe("the desk's environment from its account's snapshots (D-032)", () => {
  const row = (account_ref: string, env: "live" | "paper" | "unknown", age_s = 3, stale = false) => ({ account_ref, env, age_s, stale });
  it("is the account's latest row's, late when that row is stale", () => {
    expect(deskEnv(envByAccount([row("paper-main", "paper", 9), row("paper-main", "paper", 3)]))).toEqual({ env: "paper", late: false });
    expect(deskEnv(envByAccount([row("paper-main", "paper", 200, true)]))).toEqual({ env: "paper", late: true });
  });
  it("is unknown with no row, an @1 latest row, or accounts that name two environments", () => {
    expect(deskEnv(envByAccount([]))).toEqual({ env: "unknown", late: false });
    expect(deskEnv(envByAccount([row("live-main", "unknown")]))).toEqual({ env: "unknown", late: false });
    expect(deskEnv(envByAccount([row("live-main", "live"), row("paper-main", "paper")]))).toEqual({ env: "unknown", late: false });
    expect(deskEnv(envByAccount([row("live-main", "live")]), ["paper-main"])).toEqual({ env: "unknown", late: false });
  });
  it("an older row of the same account does not outvote its latest (an @1 row of an engine no longer snapshotted)", () => {
    expect(deskEnv(envByAccount([row("paper-main", "unknown", 900, true), row("paper-main", "paper", 3)]))).toEqual({ env: "paper", late: false });
    // a stale row of another environment does not outvote a current one either
    expect(envByAccount([row("live-main", "live", 900, true), row("live-main", "paper", 3)])["live-main"]).toEqual({ env: "paper", late: false });
  });
  it("two current rows of one account that name different environments are unknown (D-032 audit)", () => {
    expect(envByAccount([row("live-main", "live", 9), row("live-main", "paper", 3)])["live-main"]).toEqual({ env: "unknown", late: false });
    expect(envByAccount([row("paper-main", "unknown", 9), row("paper-main", "paper", 3)])["paper-main"]).toEqual({ env: "unknown", late: false });
    expect(envByAccount([row("paper-main", "paper", 9), row("paper-main", "paper", 3)])["paper-main"]).toEqual({ env: "paper", late: false });
    // with no current row, the youngest stale one names it, late
    expect(envByAccount([row("paper-main", "live", 900, true), row("paper-main", "paper", 300, true)])["paper-main"]).toEqual({ env: "paper", late: true });
  });
  it("after a move from live to paper, the old account's stale rows are not the desk's", () => {
    const rows = [row("live-main", "live", 3000, true), row("paper-main", "paper", 3)];
    expect(deskEnv(envByAccount(rows), ["paper-main"])).toEqual({ env: "paper", late: false });
  });
  it("the api's ENV_MISMATCH is a refusal with its audit line", () => {
    const o = describeOutcome("arm", 422, { error: "ARM_REFUSED", codes: ["ENV_MISMATCH"] });
    expect(o).toMatchObject({ tone: "bad", headline: "Refused" });
    expect(o.detail).toContain("ENV_MISMATCH");
    expect(o.detail).toMatch(/audit log \(arm_refused\)/);
  });
});
