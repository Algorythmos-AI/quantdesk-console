import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiResult } from "@/lib/api";

// What the morning page asks the api for: the ranges it sends, through the one api door.
const apiGet = vi.fn<(path: string, query?: Record<string, unknown>) => Promise<ApiResult<unknown>>>();
vi.mock("@/lib/api", () => ({ apiGet: (path: string, query?: Record<string, unknown>) => apiGet(path, query) }));
const { AUDIT_ROWS, readMorning } = await import("@/lib/morning-input");

describe("what the morning page asks for", () => {
  afterEach(() => void vi.useRealTimers());

  it("a range of days the desk holds, back past a long weekend, the trades of it, and enough of the audit list", async () => {
    // 20:00 New York on Tue 9 February is already Wed the 10th in UTC. A calendar fetched then starts ten days before
    // the 10th, on 31 January: a range that starts one day earlier is refused whole, and the night has no name.
    vi.useFakeTimers({ now: Date.parse("2027-02-09T20:00:00-05:00"), toFake: ["Date"] });
    apiGet.mockResolvedValue({ ok: false, reason: "unavailable", status: 503, code: null });
    await readMorning();
    const asked = (path: string) => apiGet.mock.calls.filter(([p]) => p === path).map(([, q]) => q as { from: string; to: string; since: string; limit: number });
    const back = asked("/calendar").find((q) => q.to === "2027-02-08")!;
    expect(back.from >= "2027-01-31").toBe(true);
    // Four closed days in a row are the longest weekend: the last session is within five.
    expect(back.from <= "2027-02-04").toBe(true);
    expect(Date.parse(asked("/trades")[0]!.since)).toBeLessThanOrEqual(Date.parse(`${back.from}T23:59:59-05:00`));
    expect(asked("/audit")[0]!.limit).toBe(AUDIT_ROWS);
    expect(AUDIT_ROWS).toBeGreaterThanOrEqual(50);
  });
});
