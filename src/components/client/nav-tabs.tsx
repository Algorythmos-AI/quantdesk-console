// Ported from trading-lab-research@96b66c09 dashboard/src/components/client/nav-tabs.tsx (NAV, activeHref, the scrolling tab row); changes: QuantDesk's pages, one desk, no edge-fade mask, and each link counts its own pending navigation.
"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { browserOffline } from "@/lib/control-form";
import { cn } from "@/lib/utils";
import { PendingMark } from "./pending-mark";
import { consoleUnreachable, drawIfReachable } from "./reach";

export const NAV = [
  { href: "/", label: "Today" },
  { href: "/options", label: "Options" },
  { href: "/live", label: "Live" },
  { href: "/risk", label: "Risk" },
  { href: "/calendar", label: "Calendar" },
  { href: "/readiness", label: "Readiness" },
  { href: "/trades", label: "Trades" },
  { href: "/tca", label: "TCA" },
  { href: "/drift", label: "Drift" },
  { href: "/research", label: "Research" },
  { href: "/operations", label: "Operations" },
  { href: "/host", label: "Host" },
  { href: "/engineering", label: "Engineering" },
  // Not deployed in this phase (plan revision 5): last, and labelled so.
  { href: "/gap-hunter", label: "Gap Hunter (next phase)" },
] as const;

/** The one section a path belongs to: the home page exactly, otherwise the longest section the path is under. */
export function activeHref(nav: readonly { href: string }[], pathname: string, home = "/"): string | null {
  let best: string | null = null;
  for (const { href } of nav) {
    const hit = href === home ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    if (hit && (best === null || href.length > best.length)) best = href;
  }
  return best;
}

export function NavTabs() {
  const pathname = usePathname();
  const router = useRouter();
  const current = activeHref(NAV, pathname);
  // While the console is known not to answer (or the browser has no network), a tab asks it first and goes only once
  // it answers: otherwise the router's fallback would load the browser's error page in place of the console.
  const guard = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!consoleUnreachable() && !browserOffline()) return;
    e.preventDefault();
    drawIfReachable(() => router.push(href));
  };
  return (
    <nav aria-label="Sections" className="-mb-px overflow-x-auto [scrollbar-width:none]">
      <ul className="flex min-w-max gap-1">
        {NAV.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={guard(item.href)}
              aria-current={item.href === current ? "page" : undefined}
              className={cn(
                "inline-flex h-11 items-center border-b-2 px-3 text-sm",
                item.href === current ? "border-primary text-foreground font-semibold" : "text-muted-foreground hover:text-foreground border-transparent",
              )}
            >
              {item.label}
              <PendingMark />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
