import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { envGate } from "@/lib/desk-env";
import { funnel, isFault, LIMIT_CODES } from "@/lib/options-day";
import type { OrderEvent } from "@/lib/types";
import { intentId, orderEvent } from "../fixtures/data";

// The D-032 audit of this PR: a refusal is a Fault unless every one of its codes is a limit doing its job, and the arm
// form offers arming only when the badge would read a current PAPER or LIVE, by the same function.

const NOW = Date.parse("2026-12-07T16:00:00Z");
const DAY = "2026-12-07";
const id = intentId("options_clone", NOW, 7);
const refused = (codes: string[]) =>
  funnel([orderEvent("options_clone", NOW - 3_600_000, 1, 7, { seq: 2, event: "rejected", client_order_id: `${id}-e1`, reason_code: codes[0] ?? null, ...(codes.length ? { reason_codes: codes } : {}) }) as unknown as OrderEvent], DAY).refusals[0]!;

describe("a refusal's Fault mark: only the explained limit codes are not faults", () => {
  it("the limit list is the 21 explained refusal codes (research 44cd3db), and nothing else", () => {
    expect([...LIMIT_CODES].sort()).toEqual(
      ["ALREADY_HELD", "ARM_EXPIRED", "ARM_NOT_STARTED", "CONCENTRATION", "DISARMED_LATCH", "EXPIRY_NO_OPENINGS", "KILL_2", "KILL_3", "LATCH_CORRELATED", "LATCH_DAY", "LATCH_ENGINE", "LATCH_STOP_SLIPPAGE", "LATCH_WEEK", "MARGIN_DEFICIT", "MAX_POSITIONS", "NOT_ARMED", "OUTSIDE_ENTRY_WINDOW", "PRICE_COLLAR", "QUOTE_CROSSED_OR_LOCKED", "SIZE_ZERO", "SPREAD_TOO_WIDE"].sort(),
    );
  });

  it("MAX_POSITIONS is a limit, not a fault", () => {
    expect(isFault("MAX_POSITIONS")).toBe(false);
    expect(refused(["MAX_POSITIONS"]).fault).toBe(false);
  });

  it.each(["ENV_MISMATCH", "ACCOUNT_MISMATCH", "ACCOUNT_DENYLISTED", "ACCOUNT_IS_PAPER", "ACCOUNT_NOT_PAPER", "ACCOUNT_UNVERIFIED", "ACCOUNT_FACTS_MISMATCH", "QUOTE_MISSING", "OWNER", "LATCH_UNREADABLE", "SOMETHING_NEW_FROM_EXECUTION"])("%s is a fault", (code) => {
    expect(isFault(code)).toBe(true);
    expect(refused([code]).fault).toBe(true);
  });

  it("one fault code among limits marks the row; a refusal with no code at all is a fault too", () => {
    expect(refused(["DISARMED_LATCH", "ENV_MISMATCH"]).fault).toBe(true);
    expect(refused(["SIZE_ZERO", "MAX_POSITIONS"]).fault).toBe(false);
    expect(refused([]).fault).toBe(true);
  });

  describe("the one buy of an automatic night (research QD-DEC-0007)", () => {
    const CAP = "AUTO_FIRST_NIGHT_ONE_ENTRY";
    const other = intentId("options_clone", NOW - 7_200_000, 3);
    const row = (intent: string, n: number, minutesAgo: number, over: Record<string, unknown>) => orderEvent("options_clone", NOW - minutesAgo * 60_000, 1, n, { intent_id: intent, seq: 2, ...over }) as unknown as OrderEvent;
    const refusal = (codes: string[]) => row(id, 7, 60, { event: "rejected", client_order_id: null, reason_code: codes[0], reason_codes: codes });
    const buy = (minutesAgo: number, intent = other, event = "sent") => row(intent, 3, minutesAgo, { event, client_order_id: `${intent}-e1` });
    const last = (rows: OrderEvent[]) => funnel(rows, DAY).refusals.at(-1)!;

    it("says it in a plain sentence, and claims no purchase the code does not prove", () => {
      const w = last([refusal([CAP])]).words;
      expect(w).toBe("Your limit is one buy a night, and the order service counted that night's as used. No earlier buy by this trader is on file here: another trader may have bought first, or the order service could not read its own records.");
      expect(last([buy(90), refusal([CAP])]).words).toBe("Your limit is one buy a night, and the order service counted that night's as used.");
    });
    it("after an earlier buy order of that day it is refused by the owner's limit, not a fault", () => {
      expect(last([buy(90), refusal([CAP])])).toMatchObject({ fault: false, nightLimit: true });
      expect(last([buy(90), refusal(["NOT_ARMED", CAP])])).toMatchObject({ fault: false, nightLimit: true });
    });
    it("with no earlier buy order on file it stays a fault: the service sends the same code when it cannot read its files", () => {
      for (const rows of [[], [buy(30)], [buy(90, id)], [buy(90, other, "rejected")], [row(other, 3, 90, { event: "sent", client_order_id: `${other}-p1` })]]) expect(last([...rows, refusal([CAP])])).toMatchObject({ fault: true, nightLimit: false });
    });
    it("holds for rows in any order, and beside the codes the service adds to it", () => {
      expect(last([refusal([CAP]), buy(90)])).toMatchObject({ fault: false, nightLimit: true });
      expect(last([buy(90), refusal([CAP, "SIZE_ZERO"])])).toMatchObject({ fault: false, nightLimit: true, codes: [CAP, "SIZE_ZERO"] });
      for (const code of ["KILL_1", "RESULT_UNKNOWN"]) expect(last([buy(90), refusal([CAP, code])])).toMatchObject({ fault: true, nightLimit: false });
    });
    it("a buy of the day before is no buy of this night", () => {
      const before = intentId("options_clone", NOW - 86_400_000, 3);
      expect(last([buy(1440, before), refusal([CAP])])).toMatchObject({ fault: true, nightLimit: false });
    });
    it("beside a fault it is a fault, and no other refusal is given the owner's limit", () => {
      expect(last([buy(90), refusal([CAP, "ENV_MISMATCH"])])).toMatchObject({ fault: true, nightLimit: false });
      expect(last([buy(90), refusal(["MAX_POSITIONS"])])).toMatchObject({ fault: false, nightLimit: false });
      expect(LIMIT_CODES.has(CAP)).toBe(false);
    });
  });
});

describe("arming is offered only on a current PAPER or LIVE, by the badge's own function", () => {
  it("a current paper or live view may arm; unknown, a late snapshot or a draw no longer current may not", () => {
    expect(envGate({ env: "paper", late: false }, false)).toEqual({ env: "paper", late: false, armable: true });
    expect(envGate({ env: "live", late: false }, false)).toEqual({ env: "live", late: false, armable: true });
    expect(envGate({ env: "paper", late: true }, false)).toEqual({ env: "paper", late: true, armable: false });
    expect(envGate({ env: "paper", late: false }, true)).toEqual({ env: "paper", late: true, armable: false });
    expect(envGate({ env: "unknown", late: false }, false)).toEqual({ env: "unknown", late: false, armable: false });
    expect(envGate(null, false)).toEqual({ env: "unknown", late: false, armable: false });
  });

  it("the badge and the arm form both decide by envGate", () => {
    const src = (f: string) => readFileSync(join(__dirname, "../../src/components/client", f), "utf8");
    expect(src("env-badge.tsx")).toMatch(/envGate\(/);
    expect(src("control-bar.tsx")).toMatch(/envGate\(.*, listsLate\)/);
  });
});
