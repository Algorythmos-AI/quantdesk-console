import { NextResponse, type NextRequest } from "next/server";
import { API_CSP, buildCsp, isApiPath, newNonce } from "@/lib/csp";

/**
 * Defence in depth, not authentication. The console is published only through a Cloudflare Tunnel behind Cloudflare
 * Access, which puts the owner's signed token in `Cf-Access-Jwt-Assertion` on every request. A request without one did
 * not come through Access, so it is refused here. This proves nothing about identity: the token is not verified in
 * the console (the api verifies it on every control call). `/api/livez` is open for the container health check.
 *
 * Every page then gets its Content-Security-Policy here, with a nonce made for this request (src/lib/csp.ts): Next
 * reads the policy from the request headers and puts the nonce on its own scripts. Exactly one policy goes out per
 * answer: this one for a page, and the fixed one in next.config.ts for `/api/*`.
 */
export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (path === "/api/livez") return NextResponse.next();
  if (!req.headers.get("cf-access-jwt-assertion")) {
    const headers: Record<string, string> = { "cache-control": "no-store" };
    if (!isApiPath(path)) headers["content-security-policy"] = API_CSP;
    return new NextResponse("Not through Access", { status: 401, headers });
  }
  if (isApiPath(path)) return NextResponse.next();
  const csp = buildCsp(newNonce(), process.env.NODE_ENV === "development");
  const headers = new Headers(req.headers);
  headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
