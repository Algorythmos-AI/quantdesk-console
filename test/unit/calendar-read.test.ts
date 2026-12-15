import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiResult } from "@/lib/api";

// The calendar through the one api door, driven by hand: one good answer per range serves every draw for a minute, a
// read under way is shared, and a failed read is never kept (each read reaches the broker's clock through execution's
// relay, whose budget market-data needs for its own reads).
const apiGet = vi.fn<(path: string, query?: unknown) => Promise<ApiResult<unknown>>>();
vi.mock("@/lib/api", () => ({ apiGet: (path: string, query?: unknown) => apiGet(path, query) }));
const { readCalendar } = await import("@/lib/reads");

const T0 = Date.UTC(2027, 0, 13, 16, 0, 0);
const doc = (from: string) => ({ schema: "quantdesk/calendar@1", as_of: "2027-01-13T15:59:00Z", from, to: from, days: [{ date: from, open: `${from}T09:30:00-05:00`, close: `${from}T16:00:00-05:00`, half_day: false }] });
const good = (from: string): ApiResult<unknown> => ({ ok: true, data: doc(from), status: 200 });
const down: ApiResult<never> = { ok: false, reason: "unavailable", status: 503, code: "CALENDAR_UNAVAILABLE" };
let day = 0;
/** A range no other test has used: the kept answers live as long as the module. */
const fresh = () => `2027-02-${String(++day).padStart(2, "0")}`;

describe("readCalendar", () => {
  beforeEach(() => {
    apiGet.mockReset();
    delete process.env.QD_CALENDAR_KEEP_S;
  });
  afterEach(() => delete process.env.QD_CALENDAR_KEEP_S);

  it("reads once for every draw within a minute, and again after it", async () => {
    const d = fresh();
    apiGet.mockResolvedValue(good(d));
    for (const at of [T0, T0 + 1000, T0 + 30_000, T0 + 59_999]) expect((await readCalendar(d, d, at)).ok).toBe(true);
    expect(apiGet).toHaveBeenCalledTimes(1);
    expect(apiGet.mock.calls[0]).toEqual(["/calendar", { from: d, to: d }]);
    await readCalendar(d, d, T0 + 60_000);
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
  it("shares a read that is under way", async () => {
    const d = fresh();
    let answer!: (r: ApiResult<unknown>) => void;
    apiGet.mockReturnValue(new Promise((r) => (answer = r)));
    const both = Promise.all([readCalendar(d, d, T0), readCalendar(d, d, T0 + 500)]);
    answer(good(d));
    expect((await both).map((r) => r.ok)).toEqual([true, true]);
    expect(apiGet).toHaveBeenCalledTimes(1);
  });
  it("never keeps a failed read: the next draw reads again", async () => {
    const d = fresh();
    apiGet.mockResolvedValueOnce(down).mockResolvedValueOnce(good(d));
    expect((await readCalendar(d, d, T0)).ok).toBe(false);
    expect((await readCalendar(d, d, T0 + 1000)).ok).toBe(true);
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
  it("never keeps an answer that does not fit the contract", async () => {
    const d = fresh();
    apiGet.mockResolvedValue({ ok: true, data: { nonsense: true }, status: 200 });
    expect((await readCalendar(d, d, T0)).ok).toBe(false);
    await readCalendar(d, d, T0 + 1000);
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
  it("keeps each range apart, and reads a range again after the clock is set back", async () => {
    const [a, b] = [fresh(), fresh()];
    apiGet.mockImplementation(async (_p, q) => good((q as { from: string }).from));
    await readCalendar(a, a, T0);
    await readCalendar(b, b, T0);
    expect(apiGet).toHaveBeenCalledTimes(2);
    await readCalendar(a, a, T0 - 5000);
    expect(apiGet).toHaveBeenCalledTimes(3);
  });
  it("reads on every draw when no answer is to be kept (QD_CALENDAR_KEEP_S=0)", async () => {
    process.env.QD_CALENDAR_KEEP_S = "0";
    const d = fresh();
    apiGet.mockResolvedValue(good(d));
    await readCalendar(d, d, T0);
    await readCalendar(d, d, T0 + 1);
    expect(apiGet).toHaveBeenCalledTimes(2);
  });
});

describe("calendarKeepMs", () => {
  it("is 60 s unless set to whole or part seconds from 0 to an hour", async () => {
    const { calendarKeepMs } = await import("@/lib/config");
    expect(calendarKeepMs({})).toBe(60_000);
    expect(calendarKeepMs({ QD_CALENDAR_KEEP_S: "0" })).toBe(0);
    expect(calendarKeepMs({ QD_CALENDAR_KEEP_S: "30" })).toBe(30_000);
    for (const bad of ["", " ", "-1", "3601", "soon", "NaN"]) expect(calendarKeepMs({ QD_CALENDAR_KEEP_S: bad })).toBe(60_000);
  });
});
