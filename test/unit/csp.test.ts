import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { API_CSP, buildCsp, isApiPath, newNonce } from "@/lib/csp";
import { proxy } from "@/proxy";

const directive = (csp: string, name: string) =>
  csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `)) ?? "";

const through = (path: string, headers: Record<string, string> = { "cf-access-jwt-assertion": "t" }) => proxy(new NextRequest(`http://console.test${path}`, { headers }));

describe("content security policy", () => {
  it("keeps everything to the console's own origin", () => {
    const csp = buildCsp("abc123", false);
    expect(directive(csp, "default-src")).toBe("default-src 'self'");
    expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(csp, "base-uri")).toBe("base-uri 'self'");
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
    expect(csp).not.toMatch(/https?:|\*/);
  });

  it("allows scripts only by nonce (plus what they load), never inline", () => {
    const script = directive(buildCsp("abc123", false), "script-src");
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
  });

  it("adds eval only in development (React's dev tooling needs it)", () => {
    expect(directive(buildCsp("n", true), "script-src")).toContain("'unsafe-eval'");
  });

  it("makes a fresh 128-bit nonce each time", () => {
    const a = newNonce();
    const b = newNonce();
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(16);
  });

  it("next.config.ts gives /api the fixed policy and sets no policy on a page", async () => {
    const rules = await nextConfig.headers!();
    const csp = rules.flatMap((r) => r.headers.filter((h) => h.key.toLowerCase() === "content-security-policy").map((h) => ({ source: r.source, value: h.value })));
    expect(csp).toEqual([{ source: "/api/:path*", value: API_CSP }]);
    expect(API_CSP).toBe("default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  });

  it("knows the console's own api routes from its pages", () => {
    expect(isApiPath("/api/stream")).toBe(true);
    expect(isApiPath("/api")).toBe(true);
    expect(isApiPath("/apiary")).toBe(false);
    expect(isApiPath("/")).toBe(false);
  });
});

describe("the proxy", () => {
  it("gives a page one policy with a nonce of its own, and hands the same policy to the renderer", () => {
    const a = through("/live");
    const b = through("/live");
    const csp = a.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
    expect(atob(nonce)).toHaveLength(16);
    expect(csp).toBe(buildCsp(nonce, false));
    // Next reads the nonce from the request's own copy of the header.
    expect(a.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    expect(b.headers.get("content-security-policy")).not.toBe(csp);
  });
  it("sets no policy of its own on an api route: next.config.ts does", () => {
    expect(through("/api/stream").headers.get("content-security-policy")).toBeNull();
    expect(through("/api/livez", {}).headers.get("content-security-policy")).toBeNull();
  });
  it("still refuses a request that did not come through Access, with the policy that runs nothing", () => {
    const page = through("/live", {});
    expect(page.status).toBe(401);
    expect(page.headers.get("content-security-policy")).toBe(API_CSP);
    const prefetch = through("/live", { "next-router-prefetch": "1", purpose: "prefetch" });
    expect(prefetch.status).toBe(401);
    expect(through("/api/control/kill", {}).status).toBe(401);
  });
});
