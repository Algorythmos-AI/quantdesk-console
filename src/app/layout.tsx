import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { DeskBanner } from "@/components/client/desk-banner";
import { LiveLink } from "@/components/client/live-link";
import { NavTabs } from "@/components/client/nav-tabs";
import { deskStateOf, type DeskStateRead } from "@/lib/desk-state";
import { marketPlan, type MarketPlan } from "@/lib/market-phase";
import { nyDate } from "@/lib/ny";
import { readCalendar, readControlState } from "@/lib/reads";
import { stampNow } from "@/lib/stamp";
import { mono, sans } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "QuantDesk", template: "%s · QuantDesk" },
  description: "The QuantDesk live desk.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

/**
 * The read behind the armed and kill line of this draw. It asks for the control state through the same call the
 * pages use, which is asked once per draw (lib/reads.ts): a page that reads it too costs no second read. It is asked
 * on every draw of every page, the ones with no switch of their own included, and with every timed refresh. It never
 * rejects: a read that fails, or throws, is null, which the line says as "not known".
 */
async function deskRead(): Promise<DeskStateRead | null> {
  try {
    const control = await readControlState();
    // The document's age is taken when the read returns, not at the start of the draw: a slow read is not made to
    // look younger than it is.
    return deskStateOf(control.ok ? { ok: true, data: control.data } : { ok: false }, new Date());
  } catch {
    return null;
  }
}

/** Days of the calendar the strip asks for: today and the next ten, enough to reach the next open over any holiday. */
const MARKET_DAYS = 10;

/**
 * The market phase of this draw, from the session calendar, worked out against the draw's own time (`stamp`, the
 * console's clock) so the browser counts on from the same moment as every other age on the page. Null when the
 * calendar cannot be read: the strip says the market hours are not known. Never rejects.
 */
async function marketRead(stamp: number): Promise<MarketPlan | null> {
  try {
    const until = nyDate(stamp + MARKET_DAYS * 86_400_000);
    const cal = await readCalendar(nyDate(stamp), until);
    return cal.ok ? marketPlan(cal.data, stamp) : null;
  } catch {
    return null;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every document is drawn for its own request, the not-found page included: the script policy admits only scripts
  // that carry the request's nonce (src/proxy.ts), and a page built ahead of time would carry none.
  await connection();
  // Started here and not waited for: the frame goes out at once, and the line takes the answer when it comes.
  const stamp = stampNow();
  const desk = deskRead();
  const market = marketRead(stamp);
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-2">
          Skip to the page
        </a>
        <header className="border-border bg-card border-b">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4 pt-2">
            <p className="text-base font-bold">QuantDesk</p>
            <LiveLink />
          </div>
          <div className="mx-auto max-w-6xl px-4">
            <NavTabs />
          </div>
        </header>
        <DeskBanner read={desk} market={market} stamp={stamp} />
        <main id="main" className="mx-auto max-w-6xl space-y-4 px-4 py-4">
          {children}
        </main>
      </body>
    </html>
  );
}
