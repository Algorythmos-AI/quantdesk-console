// Ported from trading-lab-research@96b66c09 dashboard/src/proxy.ts (buildCsp, newNonce); changes: split from the proxy so next.config.ts and the tests can read them, plus the fixed policy for answers that are not pages.

/**
 * The policy of a page: everything from the console's own origin and nothing else. Scripts run only with this
 * request's nonce, which Next puts on its own inline bootstrap scripts when it finds the policy on the request
 * (src/proxy.ts sets it); 'strict-dynamic' lets those scripts load their chunks. There is no 'unsafe-inline' for
 * scripts. Styles keep it: the bars and charts set inline styles, and a style cannot run code. `connect-src 'self'`
 * is the live-updates stream and the control calls, both on this origin.
 */
export function buildCsp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/** A fresh 128-bit nonce, base64. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/** The policy of every answer that is not a page (`/api/*`, a refusal): it is data, so it may load and run nothing. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** Whether a path is one of the console's own routes under `/api/`, which next.config.ts gives `API_CSP`. */
export const isApiPath = (pathname: string): boolean => pathname === "/api" || pathname.startsWith("/api/");
