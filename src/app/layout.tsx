import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { LiveLink } from "@/components/client/live-link";
import { NavTabs } from "@/components/client/nav-tabs";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "QuantDesk", template: "%s · QuantDesk" },
  description: "The QuantDesk live desk.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Every document is drawn for its own request, the not-found page included: the script policy admits only scripts
  // that carry the request's nonce (src/proxy.ts), and a page built ahead of time would carry none.
  await connection();
  return (
    <html lang="en">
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
        <main id="main" className="mx-auto max-w-6xl space-y-4 px-4 py-4">
          {children}
        </main>
      </body>
    </html>
  );
}
