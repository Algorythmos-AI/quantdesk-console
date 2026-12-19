import { describe, expect, it } from "vitest";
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
