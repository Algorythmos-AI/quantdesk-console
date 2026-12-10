import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page's one way of asking whether the console answers (components/client/reach.ts). Its state is the module's
// own, so each test takes the module anew.
type Reach = typeof import("@/components/client/reach");
let reach: Reach;
const ok = () => new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
const fail = () => Promise.reject(new TypeError("failed to fetch"));
const ORIGIN = "https://desk.example";
/** A Cloudflare edge error page: what the edge answers when the console behind it is down, whatever the session. */
const edge = (status: number) => new Response(`<!DOCTYPE html><html><title>${status}</title><body>Cloudflare</body></html>`, { status, headers: { "content-type": "text/html; charset=UTF-8", server: "cloudflare", "cf-ray": "8f0000000000-SYD" } });

beforeEach(async () => {
  vi.resetModules();
  reach = await import("@/components/client/reach");
});
afterEach(() => {
  vi.useRealTimers();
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
    // A redirect is not followed: it is how the sign-in answers once the session expired.
    expect(init.redirect).toBe("manual");
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("no network: no ask is made, and the console is not answering at once", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const fetched = vi.fn(async () => ok());
    vi.stubGlobal("fetch", fetched);
    expect(await reach.askConsole()).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
    expect(reach.consoleUnreachable()).toBe(true);
  });
  it("a broken connection, an error status or a page that is not the console's is no answer, said after two in a row", async () => {
    for (const answer of [fail, async () => edge(502), async () => new Response("<html>hi</html>", { status: 200, headers: { "content-type": "text/html" } }), async () => new Response(JSON.stringify({ status: "starting" }), { status: 200 })]) {
      vi.resetModules();
      reach = await import("@/components/client/reach");
      vi.stubGlobal("fetch", vi.fn(answer));
      expect(await reach.askConsole()).toBe(false);
      expect(reach.consoleUnreachable()).toBe(false);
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
    vi.stubGlobal("fetch", vi.fn(fail));
    await reach.askConsole();
    await reach.askConsole();
    await reach.askConsole();
    expect(told).toHaveBeenCalledTimes(1);
  });
});

describe("a slow phone link is not a console that is down", () => {
  /** A fetch that answers after `ms`, and gives up when its signal is aborted, as a browser's does. */
  const slow = (ms: number, answer: () => Response) =>
    vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const t = setTimeout(() => resolve(answer()), ms);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new DOMException("timed out", "TimeoutError"));
          });
        }),
    );
  it("waits eight seconds for an answer", () => {
    expect(reach.PROBE_TIMEOUT_MS).toBe(8000);
  });
  it("an answer that takes five seconds is an answer", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", slow(5000, ok));
    const asked = reach.askConsole();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await asked).toBe(true);
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("one miss skips that draw and says nothing; two in a row say the console cannot be reached", async () => {
    const told = vi.fn();
    reach.subscribeReach(told);
    vi.useFakeTimers();
    vi.stubGlobal("fetch", slow(20_000, ok));
    const first = reach.askConsole();
    await vi.advanceTimersByTimeAsync(reach.PROBE_TIMEOUT_MS);
    // The draw is not let go, but the page does not say anything yet.
    expect(await first).toBe(false);
    expect(reach.consoleUnreachable()).toBe(false);
    expect(told).not.toHaveBeenCalled();
    const second = reach.askConsole();
    await vi.advanceTimersByTimeAsync(reach.PROBE_TIMEOUT_MS);
    expect(await second).toBe(false);
    expect(reach.consoleUnreachable()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
  });
  it("a miss between two answers starts the count again", async () => {
    vi.stubGlobal("fetch", vi.fn(fail));
    await reach.askConsole();
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await reach.askConsole();
    vi.stubGlobal("fetch", vi.fn(fail));
    await reach.askConsole();
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("two asks that fail together are one miss, not two in a row", async () => {
    vi.stubGlobal("fetch", vi.fn(fail));
    await Promise.all([reach.askConsole(), reach.askConsole()]);
    expect(reach.consoleUnreachable()).toBe(false);
    await reach.askConsole();
    expect(reach.consoleUnreachable()).toBe(true);
  });
  it("an open stream that beat within thirty seconds is the console answering, whatever the asks find", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(fail));
    reach.streamBeat();
    expect(await reach.askConsole()).toBe(false);
    expect(await reach.askConsole()).toBe(false);
    expect(await reach.askConsole()).toBe(false);
    expect(reach.consoleUnreachable()).toBe(false);
    // Thirty seconds without a beat: the asks decide again.
    vi.advanceTimersByTime(reach.BEAT_COUNTS_FOR_MS + 1);
    await reach.askConsole();
    await reach.askConsole();
    expect(reach.consoleUnreachable()).toBe(true);
  });
  it("a stream that has closed counts for nothing, however recent its last beat", async () => {
    vi.stubGlobal("fetch", vi.fn(fail));
    reach.streamBeat();
    reach.streamClosed();
    await reach.askConsole();
    await reach.askConsole();
    expect(reach.consoleUnreachable()).toBe(true);
  });
  it("a recent beat never hides the sign-in answering for the console", async () => {
    reach.streamBeat();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } })));
    await reach.askConsole();
    expect(reach.consoleSignedOut()).toBe(true);
  });
});

describe("answers that come back out of order", () => {
  it("an answer older than the last one taken changes nothing", async () => {
    const resolvers: ((r: Response) => void)[] = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => resolvers.push(resolve))));
    const older = reach.askConsole();
    const newer = reach.askConsole();
    // The newer ask is answered first, by the console.
    resolvers[1]!(ok());
    expect(await newer).toBe(true);
    // Then the older one comes back from the sign-in: it is not taken.
    resolvers[0]!(new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } }));
    expect(await older).toBe(false);
    expect(reach.consoleSignedOut()).toBe(false);
    expect(reach.consoleUnreachable()).toBe(false);
  });
  it("an older miss does not count towards two in a row", async () => {
    const resolvers: ((r: Response) => void)[] = [];
    const rejecters: ((e: unknown) => void)[] = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve, reject) => (resolvers.push(resolve), rejecters.push(reject)))));
    const a = reach.askConsole();
    const b = reach.askConsole();
    rejecters[1]!(new TypeError("x"));
    await b;
    rejecters[0]!(new TypeError("x"));
    await a;
    expect(reach.consoleUnreachable()).toBe(false);
  });
});

describe("signed out of the sign-in in front of the console, and the console being down", () => {
  it("a redirect, or an answer from another origin, is signed out", async () => {
    const opaque = { type: "opaqueredirect", status: 0, ok: false, url: `${ORIGIN}/api/livez`, json: async () => null };
    expect(await reach.readHealth(opaque, ORIGIN)).toBe("signed_out");
    expect(await reach.readHealth(new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } }), ORIGIN)).toBe("signed_out");
    expect(await reach.readHealth({ status: 200, ok: true, redirected: true, url: "https://team.cloudflareaccess.com/login", json: async () => ({ status: "ok" }) }, ORIGIN)).toBe("signed_out");
    expect(await reach.readHealth({ status: 200, ok: true, url: "https://team.cloudflareaccess.com/x", json: async () => ({ status: "ok" }) }, ORIGIN)).toBe("signed_out");
  });
  it("every Cloudflare error page is the console not answering, never signed out", async () => {
    for (const status of [500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]) {
      expect(await reach.readHealth(edge(status), ORIGIN), String(status)).toBe("unreachable");
    }
  });
  it("a 401 or 403 is signed out only with Access's own mark on it; a WAF block is not", async () => {
    // Cloudflare's WAF, or anything else in the way: an HTML 403 with no Access mark.
    expect(await reach.readHealth(edge(403), ORIGIN)).toBe("unreachable");
    expect(await reach.readHealth(new Response("{}", { status: 401 }), ORIGIN)).toBe("unreachable");
    expect(await reach.readHealth(new Response("{}", { status: 403 }), ORIGIN)).toBe("unreachable");
    // Access: one of its cf-access-* headers, or its sign-in host in Location.
    expect(await reach.readHealth(new Response("", { status: 401, headers: { "cf-access-domain": "desk.example" } }), ORIGIN)).toBe("signed_out");
    expect(await reach.readHealth(new Response("", { status: 403, headers: { "CF-Access-Aud": "x" } }), ORIGIN)).toBe("signed_out");
    expect(await reach.readHealth(new Response("", { status: 401, headers: { location: "https://desk-team.cloudflareaccess.com/cdn-cgi/access/login/x" } }), ORIGIN)).toBe("signed_out");
    // A host that only looks like Access's is not.
    expect(await reach.readHealth(new Response("", { status: 401, headers: { location: "https://cloudflareaccess.com.evil.example/x" } }), ORIGIN)).toBe("unreachable");
  });
  it("an HTML page that answers 200 at the console's own address is not the console: no answer, not signed out", async () => {
    expect(await reach.readHealth(new Response("<html>sign in</html>", { status: 200, headers: { "content-type": "text/html" } }), ORIGIN)).toBe("unreachable");
  });
  it("the console's own answers", async () => {
    expect(await reach.readHealth(ok(), ORIGIN)).toBe("ok");
    expect(await reach.readHealth(new Response(JSON.stringify({ status: "starting" }), { status: 200 }), ORIGIN)).toBe("unreachable");
  });
  it("signed out is said at once, nothing is drawn, and it clears when the console answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } })));
    expect(await reach.askConsole()).toBe(false);
    expect(reach.consoleSignedOut()).toBe(true);
    expect(reach.consoleUnreachable()).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await reach.askConsole();
    expect(reach.consoleSignedOut()).toBe(false);
    expect(reach.consoleUnreachable()).toBe(false);
  });
});

describe("the sign-in reload", () => {
  it("asks first, and reloads, let through the navigation guard once, when the sign-in answers", async () => {
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload, origin: ORIGIN } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } })));
    expect(reach.takeAllowedLoad()).toBe(false);
    expect(await reach.reloadToSignIn()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reach.takeAllowedLoad()).toBe(true);
    expect(reach.takeAllowedLoad()).toBe(false);
  });
  it("reloads when the console answers", async () => {
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload, origin: ORIGIN } });
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    expect(await reach.reloadToSignIn()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it("does not reload when nothing answers: the reload would be the browser's error page", async () => {
    const reload = vi.fn();
    vi.stubGlobal("window", { location: { reload, origin: ORIGIN } });
    for (const answer of [fail, async () => edge(530)]) {
      vi.stubGlobal("fetch", vi.fn(answer));
      expect(await reach.reloadToSignIn()).toBe(false);
    }
    expect(reload).not.toHaveBeenCalled();
    expect(reach.takeAllowedLoad()).toBe(false);
  });
});

describe("staying on the page", () => {
  it("a navigation turned down shows the line until the console answers again", async () => {
    expect(reach.stayedSince()).toBe(0);
    reach.stayHere();
    expect(reach.stayedSince()).toBeGreaterThan(0);
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    await reach.askConsole();
    expect(reach.stayedSince()).toBe(0);
  });
  it("a draw runs only once the console has answered this very ask; otherwise the page stays", async () => {
    const draw = vi.fn();
    vi.stubGlobal("fetch", vi.fn(fail));
    // Even with a recent beat: a draw that fails is the browser's error page.
    reach.streamBeat();
    reach.drawIfReachable(draw);
    await vi.waitFor(() => expect(reach.stayedSince()).toBeGreaterThan(0));
    expect(draw).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => ok()));
    reach.drawIfReachable(draw);
    await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
    expect(reach.stayedSince()).toBe(0);
  });
});
