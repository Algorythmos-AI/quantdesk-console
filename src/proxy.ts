import { NextResponse, type NextRequest } from "next/server";

/**
 * Defence in depth, not authentication. The console is published only through a Cloudflare Tunnel behind Cloudflare
 * Access, which puts the owner's signed token in `Cf-Access-Jwt-Assertion` on every request. A request without one did
 * not come through Access, so it is refused here. This proves nothing about identity: the token is not verified in
 * the console (the api verifies it on every control call). `/api/livez` is open for the container health check.
 */
export function proxy(req: NextRequest) {
  if (req.nextUrl.pathname === "/api/livez") return NextResponse.next();
  if (!req.headers.get("cf-access-jwt-assertion")) {
    return new NextResponse("Not through Access", { status: 401, headers: { "cache-control": "no-store" } });
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
