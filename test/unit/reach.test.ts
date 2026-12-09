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

describe("signed out of the sign-in in front of the console", () => {
  const html = () => new Response("<html>sign in</html>", { status: 200, headers: { "content-type": "text/html" } });
  it("asks without following a redirect, so a redirect is seen as one", async () => {
    const fetched = vi.fn(async () => ok());
    vi.stubGlobal("fetch", fetched);
    await reach.askConsole();
    expect((fetched.mock.calls[0] as unknown as [string, RequestInit])[1].redirect).toBe("manual");
  });
  it("a redirect, a 401 or 403, or an HTML page is signed out, not no answer", async () => {
    const origin = "https://desk.example";
    const opaque = { type: "opaqueredirect", status: 0, ok: false, url: `${origin}/api/livez`, json: async () => null };
    expect(await reach.readHealth(opaque, origin)).toBe("signed_out");
    expect(await reach.readHealth(new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } }), origin)).toBe("signed_out");
    expect(await reach.readHealth(new Response("{}", { status: 401 }), origin)).toBe("signed_out");
    expect(await reach.readHealth(new Response("{}", { status: 403 }), origin)).toBe("signed_out");
    expect(await reach.readHealth(html(), origin)).toBe("signed_out");
    // A followed redirect, or an answer from another origin.
    expect(await reach.readHealth({ status: 200, ok: true, redirected: true, url: "https://team.cloudflareaccess.com/login", json: async () => ({ status: "ok" }) }, origin)).toBe("signed_out");
    expect(await reach.readHealth({ status: 200, ok: true, url: "https://team.cloudflareaccess.com/x", json: async () => ({ status: "ok" }) }, origin)).toBe("signed_out");
    // The console's own answers.
    expect(await reach.readHealth(ok(), origin)).toBe("ok");
    expect(await reach.readHealth(new Response("bad gateway", { status: 502 }), origin)).toBe("unreachable");
    expect(await reach.readHealth(new Response(JSON.stringify({ status: "starting" }), { status: 200 }), origin)).toBe("unreachable");
  });
  it("is recorded as signed out: nothing is drawn, and it clears when the console answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 403 })));
    expect(await reach.askConsole()).toBe(false);
    expect(reach.consoleSignedOut()).toBe(true);
    expect(reach.consoleUnreachable()).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("x"))));
    await reach.askConsole();
    expect(reach.consoleSignedOut()).toBe(false);
    expect(reach.consoleUnreachable()).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await reach.askConsole();
    expect(reach.consoleSignedOut()).toBe(false);
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("the sign-in reload is let through the navigation guard once, and only once", () => {
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload } });
    expect(reach.takeAllowedLoad()).toBe(false);
    reach.reloadToSignIn();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reach.takeAllowedLoad()).toBe(true);
    expect(reach.takeAllowedLoad()).toBe(false);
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
