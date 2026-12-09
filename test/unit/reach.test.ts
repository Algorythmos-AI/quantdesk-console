import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page's one way of asking whether the console answers (components/client/reach.ts). Its state is the module's
// own, so each test takes the module anew.
type Reach = typeof import("@/components/client/reach");
let reach: Reach;
const ok = () => new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(async () => {
  vi.resetModules();
  reach = await import("@/components/client/reach");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("asking the console whether it answers", () => {
  it("asks its own health route, uncached, and takes only the console's ok as an answer", async () => {
    const fetched = vi.fn(async () => ok());
    vi.stubGlobal("fetch", fetched);
    expect(await reach.askConsole()).toBe(true);
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/livez");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("no network, a broken connection, an error status or a page that is not the console's: not answering", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const fetched = vi.fn(async () => ok());
    vi.stubGlobal("fetch", fetched);
    expect(await reach.askConsole()).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { onLine: true });
    for (const answer of [
      async () => Promise.reject(new TypeError("failed to fetch")),
      async () => new Response("bad gateway", { status: 502 }),
      async () => new Response("<html>sign in</html>", { status: 200, headers: { "content-type": "text/html" } }),
      async () => new Response(JSON.stringify({ status: "starting" }), { status: 200 }),
    ]) {
      vi.stubGlobal("fetch", vi.fn(answer));
      expect(await reach.askConsole()).toBe(false);
      expect(reach.consoleUnreachable()).toBe(true);
    }
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    expect(await reach.askConsole()).toBe(true);
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("tells its listeners when what it found changes, and only then", async () => {
    const told = vi.fn();
    reach.subscribeReach(told);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await reach.askConsole();
    expect(told).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("x"))));
    await reach.askConsole();
    await reach.askConsole();
    expect(told).toHaveBeenCalledTimes(1);
  });
});

describe("staying on the page", () => {
  it("a navigation turned down marks the console as not answering and shows the line, until it answers again", async () => {
    expect(reach.stayedSince()).toBe(0);
    reach.stayHere();
    expect(reach.stayedSince()).toBeGreaterThan(0);
    expect(reach.consoleUnreachable()).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await reach.askConsole();
    expect(reach.stayedSince()).toBe(0);
  });
  it("a draw runs only once the console has answered; otherwise the page stays", async () => {
    const draw = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("x"))));
    reach.drawIfReachable(draw);
    await vi.waitFor(() => expect(reach.stayedSince()).toBeGreaterThan(0));
    expect(draw).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    reach.drawIfReachable(draw);
    await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
    expect(reach.stayedSince()).toBe(0);
  });
});
