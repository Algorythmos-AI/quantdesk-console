/**
 * Whether a request comes from one of the console's own pages. The console's read routes that a page calls by itself
 * (`/api/stream`, `/api/live/...`) answer nothing else: another site must not be able to have the owner's browser
 * read the desk for it.
 *
 * The browser's own word decides when it gives one: `Sec-Fetch-Site` is set by the browser, a page cannot change
 * it, and only `same-origin` is let through. A browser that does not send it must show an `Origin`, or with no
 * `Origin` a `Referer`, that is the console's own; the console's name is read as `lib/control.ts` reads it for a
 * control call. A request that says nothing of where it comes from is refused.
 */
export function fromOwnPage(h: Headers): boolean {
  const site = h.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  const own = h.get("x-forwarded-host") ?? h.get("host");
  const from = h.get("origin") ?? h.get("referer");
  if (!own || !from) return false;
  try {
    return new URL(from).host === own;
  } catch {
    return false;
  }
}
