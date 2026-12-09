import { describe, expect, it } from "vitest";
import { browserOffline, holdsNavigation, LINK_WORDS, linkState } from "@/lib/link-state";

describe("the browser's own word that it has no network", () => {
  it("is offline only when it says so outright", () => {
    expect(browserOffline({ onLine: false })).toBe(true);
    expect(browserOffline({ onLine: true })).toBe(false);
    // A browser, or a server draw, that does not say: never taken as offline, so nothing is refused on a guess.
    expect(browserOffline({})).toBe(false);
    expect(browserOffline(undefined)).toBe(false);
  });
});

describe("what the live link says", () => {
  const base = { offline: false, stalled: false, silent: false, conn: "live" as const, dropping: false };
  it("says offline before anything else: with no network nothing on the page is being updated", () => {
    expect(linkState({ ...base, offline: true })).toBe("offline");
    expect(linkState({ ...base, offline: true, stalled: true, silent: true, dropping: true })).toBe("offline");
    // An open stream that has not yet noticed the network is gone is not "live" offline.
    expect(linkState({ ...base, offline: true, conn: "live" })).not.toBe("live");
    expect(LINK_WORDS.offline).toMatch(/^Offline/);
    expect(LINK_WORDS.offline).toMatch(/nothing on this page is being updated/);
  });
  it("says the console cannot be reached next: online by the browser's word, and still nothing reaches the page", () => {
    expect(linkState({ ...base, unreachable: true })).toBe("unreachable");
    expect(linkState({ ...base, unreachable: true, stalled: true, silent: true })).toBe("unreachable");
    expect(linkState({ ...base, unreachable: true, offline: true })).toBe("offline");
    expect(LINK_WORDS.unreachable).toMatch(/^Cannot reach the console/);
    expect(LINK_WORDS.unreachable).toMatch(/nothing on this page is being updated/);
  });
  it("says signed out, not cannot reach, when the sign-in answered for the console", () => {
    expect(linkState({ ...base, signedOut: true, unreachable: true })).toBe("signed_out");
    expect(linkState({ ...base, signedOut: true, offline: true })).toBe("offline");
    expect(LINK_WORDS.signed_out).toBe("Signed out: reload to sign in");
    expect(LINK_WORDS.signed_out).not.toMatch(/Cannot reach/);
  });
  it("keeps the order it had online: stalled, then silent, then the stream's own state", () => {
    expect(linkState(base)).toBe("live");
    expect(linkState({ ...base, dropping: true })).toBe("degraded");
    expect(linkState({ ...base, silent: true, dropping: true })).toBe("silent");
    expect(linkState({ ...base, stalled: true, silent: true })).toBe("stalled");
    expect(linkState({ ...base, conn: "reconnecting", dropping: true })).toBe("reconnecting");
    expect(linkState({ ...base, conn: "connecting" })).toBe("connecting");
  });
  it("says live in words only when the stream is live", () => {
    for (const [state, words] of Object.entries(LINK_WORDS)) {
      if (state === "live" || state === "degraded") expect(words).toMatch(/^Live updates on/);
      else expect(words).not.toMatch(/^Live updates on/);
    }
  });
});

describe("which navigations the page holds while it asks the console", () => {
  const ORIGIN = "https://desk.example";
  const nav = (o: Partial<{ cancelable: boolean; navigationType: string; hashChange: boolean; downloadRequest: string | null; formData: unknown; url: string; sameDocument: boolean }> = {}) => ({
    cancelable: o.cancelable ?? true,
    navigationType: o.navigationType ?? "push",
    hashChange: o.hashChange ?? false,
    downloadRequest: o.downloadRequest ?? null,
    formData: o.formData ?? null,
    destination: { url: o.url ?? `${ORIGIN}/risk`, sameDocument: o.sameDocument ?? false },
  });
  it("holds a load of a new document of the console: a link, a reload, a replace", () => {
    expect(holdsNavigation(nav(), ORIGIN)).toBe(true);
    expect(holdsNavigation(nav({ navigationType: "reload" }), ORIGIN)).toBe(true);
    expect(holdsNavigation(nav({ navigationType: "replace" }), ORIGIN)).toBe(true);
  });
  it("never holds a form that posts: held and sent again it would go as a GET, without its body", () => {
    expect(holdsNavigation(nav({ formData: new FormData() }), ORIGIN)).toBe(false);
    expect(holdsNavigation(nav({ formData: {} }), ORIGIN)).toBe(false);
  });
  it("leaves alone what it cannot or need not hold", () => {
    expect(holdsNavigation(nav({ cancelable: false }), ORIGIN)).toBe(false);
    expect(holdsNavigation(nav({ navigationType: "traverse" }), ORIGIN)).toBe(false);
    expect(holdsNavigation(nav({ hashChange: true }), ORIGIN)).toBe(false);
    expect(holdsNavigation(nav({ downloadRequest: "" }), ORIGIN)).toBe(false);
    expect(holdsNavigation(nav({ sameDocument: true }), ORIGIN)).toBe(false);
    expect(holdsNavigation(nav({ url: "https://team.cloudflareaccess.com/login" }), ORIGIN)).toBe(false);
  });
});
