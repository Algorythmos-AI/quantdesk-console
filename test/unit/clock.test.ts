import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runningTickers, subscribeEvery, tickAll } from "@/components/client/use-now";
import { elapsedS } from "@/lib/freshness";

describe("the shared clock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T15:00:00.250Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs one timer for every reader of an interval, and tells them all on the same tick", () => {
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    const offs = [a, b, c].map((fn) => subscribeEvery(1000)(fn));
    expect(runningTickers()).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(750);
    expect([a, b, c].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
    vi.advanceTimersByTime(3000);
    expect([a, b, c].map((fn) => fn.mock.calls.length)).toEqual([4, 4, 4]);
    expect(vi.getTimerCount()).toBe(1);
    offs.forEach((off) => off());
  });

  it("ticks on the wall clock's whole second, not one interval after the first reader arrived", () => {
    const fn = vi.fn();
    const off = subscribeEvery(1000)(fn);
    vi.advanceTimersByTime(749);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(Date.now() % 1000).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(Date.now() % 1000).toBe(0);
    off();
  });

  it("stops with its last reader and starts again with the next", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = subscribeEvery(1000)(a);
    const offB = subscribeEvery(1000)(b);
    offA();
    expect(runningTickers()).toBe(1);
    offB();
    expect(runningTickers()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
    const offC = subscribeEvery(1000)(a);
    expect(runningTickers()).toBe(1);
    offC();
  });

  it("gives every reader of an interval the same subscribe function", () => {
    expect(subscribeEvery(1000)).toBe(subscribeEvery(1000));
    expect(subscribeEvery(1000)).not.toBe(subscribeEvery(250));
  });
});

describe("the shared clock's edges", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T15:00:00.250Z"));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("starts no timer when its last reader leaves on the first tick", () => {
    const off: { fn: () => void } = { fn: () => undefined };
    off.fn = subscribeEvery(1000)(() => off.fn());
    vi.advanceTimersByTime(750);
    expect(runningTickers()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tells every reader at once when the tab is shown again, and not when it is hidden", () => {
    const handlers: Record<string, () => void> = {};
    const doc = { visibilityState: "hidden", addEventListener: (t: string, fn: () => void) => void (handlers[t] = fn), removeEventListener: (t: string) => void delete handlers[t] };
    vi.stubGlobal("document", doc);
    const a = vi.fn();
    const b = vi.fn();
    const offA = subscribeEvery(1000)(a);
    const offB = subscribeEvery(250)(b);
    expect(handlers.visibilitychange).toBeTypeOf("function");
    handlers.visibilitychange!();
    expect(a).not.toHaveBeenCalled();
    doc.visibilityState = "visible";
    handlers.visibilitychange!();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offA();
    expect(handlers.visibilitychange).toBeTypeOf("function");
    offB();
    // The last reader has left: the page is no longer listened to.
    expect(handlers.visibilitychange).toBeUndefined();
  });

  it("tickAll tells readers without waiting for a timer", () => {
    const a = vi.fn();
    const off = subscribeEvery(1000)(a);
    tickAll();
    expect(a).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("seconds since a draw", () => {
  const at = (wallMs: number, monoMs: number) => ({ wallMs, monoMs });
  it("is whole seconds, and never negative", () => {
    expect(elapsedS(at(5000, 100), at(5999, 1099))).toBe(0);
    expect(elapsedS(at(5000, 100), at(6000, 1100))).toBe(1);
    expect(elapsedS(at(5000, 100), at(36_500, 31_600))).toBe(31);
    expect(elapsedS(at(5000, 100), at(4000, 50))).toBe(0);
    expect(elapsedS(at(5000, 100), at(Number.NaN, Number.NaN))).toBe(0);
  });
  it("counts a sleep the monotonic clock did not: the wall clock's larger figure is the age", () => {
    // Drawn, then the computer slept 40 s: the monotonic clock moved 3 s, the wall clock 43 s.
    expect(elapsedS(at(1_000_000, 500), at(1_043_000, 3500))).toBe(43);
  });
  it("is not made younger by a wall clock that was set back", () => {
    expect(elapsedS(at(1_000_000, 500), at(400_000, 45_500))).toBe(45);
  });
  it("a draw first seen 3 s before a 40 s sleep is past the page's 30 s limit on waking, on the first tick", () => {
    const seen = at(1_000_000, 500);
    const woke = at(1_043_000, 3500);
    expect(elapsedS(seen, woke)).toBeGreaterThan(30);
  });
});
