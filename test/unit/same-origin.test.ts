import { describe, expect, it } from "vitest";
import { fromOwnPage } from "@/lib/same-origin";

const h = (o: Record<string, string>) => new Headers({ host: "console.test", ...o });

describe("whether a request comes from one of the console's own pages", () => {
  it("takes the browser's word when it gives one: same-origin, and nothing else", () => {
    expect(fromOwnPage(h({ "sec-fetch-site": "same-origin" }))).toBe(true);
    for (const site of ["cross-site", "same-site", "none", ""]) expect(fromOwnPage(h({ "sec-fetch-site": site })), site).toBe(false);
  });
  it("does not let an origin or a referer speak over the browser's word", () => {
    expect(fromOwnPage(h({ "sec-fetch-site": "cross-site", origin: "https://console.test", referer: "https://console.test/live" }))).toBe(false);
    expect(fromOwnPage(h({ "sec-fetch-site": "same-origin", origin: "https://evil.example" }))).toBe(true);
  });
  it("without that word, needs an origin that is the console's own", () => {
    expect(fromOwnPage(h({ origin: "https://console.test" }))).toBe(true);
    expect(fromOwnPage(h({ origin: "https://evil.example" }))).toBe(false);
    expect(fromOwnPage(h({ origin: "https://console.test.evil.example" }))).toBe(false);
    expect(fromOwnPage(h({ origin: "null" }))).toBe(false);
  });
  it("or, with no origin either, a referer that is a page of the console", () => {
    expect(fromOwnPage(h({ referer: "https://console.test/live?x=1" }))).toBe(true);
    expect(fromOwnPage(h({ referer: "https://evil.example/console.test" }))).toBe(false);
    expect(fromOwnPage(h({ referer: "not a url" }))).toBe(false);
  });
  it("an origin that is not the console's is not saved by a referer that is", () => {
    expect(fromOwnPage(h({ origin: "https://evil.example", referer: "https://console.test/live" }))).toBe(false);
  });
  it("refuses a request that says nothing of where it comes from", () => {
    expect(fromOwnPage(h({}))).toBe(false);
    expect(fromOwnPage(new Headers({ origin: "https://console.test" }))).toBe(false);
  });
  it("reads the console's own name as the proxy in front of it gives it", () => {
    expect(fromOwnPage(h({ "x-forwarded-host": "desk.example", origin: "https://desk.example" }))).toBe(true);
    expect(fromOwnPage(h({ "x-forwarded-host": "desk.example", origin: "https://console.test" }))).toBe(false);
  });
});
