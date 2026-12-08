import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runningTickers, subscribeEvery } from "@/components/client/use-now";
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

describe("seconds since a draw", () => {
  it("is zero before the clock is known, whole seconds after, and never negative", () => {
    expect(elapsedS(null, 5000)).toBe(0);
    expect(elapsedS(5999, 5000)).toBe(0);
    expect(elapsedS(6000, 5000)).toBe(1);
    expect(elapsedS(36_500, 5000)).toBe(31);
    expect(elapsedS(4000, 5000)).toBe(0);
    expect(elapsedS(Number.NaN, 5000)).toBe(0);
  });
});
