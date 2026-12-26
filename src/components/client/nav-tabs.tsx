// Ported from trading-lab-research@96b66c09 dashboard/src/components/client/nav-tabs.tsx (NAV, activeHref, the scrolling tab row); changes: QuantDesk's pages grouped into sections with a row of the section's pages, rows that wrap instead of scroll, one desk, and each link counts its own pending navigation.
"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { browserOffline } from "@/lib/control-form";
import { cn } from "@/lib/utils";
import { PendingMark } from "./pending-mark";
import { consoleUnreachable, drawIfReachable } from "./reach";

/** The pages, in order: every one keeps the address it always had. */
export const NAV = [
  { href: "/morning", label: "Morning", group: "Desk" },
  { href: "/", label: "Today", group: "Desk" },
  { href: "/options", label: "Options", group: "Desk" },
  { href: "/live", label: "Live", group: "Desk" },
  { href: "/switch", label: "Switch", group: "Desk" },
  { href: "/risk", label: "Risk", group: "Risk" },
  { href: "/calendar", label: "Calendar", group: "Risk" },
  { href: "/readiness", label: "Readiness", group: "Risk" },
  { href: "/trades", label: "Trades", group: "Review" },
  { href: "/tca", label: "TCA", group: "Review" },
  { href: "/drift", label: "Drift", group: "Review" },
  { href: "/research", label: "Research", group: "Review" },
  { href: "/operations", label: "Operations", group: "System" },
  { href: "/host", label: "Host", group: "System" },
  { href: "/engineering", label: "Engineering", group: "System" },
  // Not deployed in this phase (plan revision 5): last, a section of its own, and labelled so.
  { href: "/gap-hunter", label: "Gap Hunter", group: "Gap Hunter" },
] as const;

/** The sections, in order, each leading to its first page. */
export const GROUPS = ["Desk", "Risk", "Review", "System", "Gap Hunter"] as const;
type Group = (typeof GROUPS)[number];
const NEXT_PHASE: Group = "Gap Hunter";
const firstOf = (g: Group): string => NAV.find((n) => n.group === g)!.href;

/** The one section a path belongs to: the home page exactly, otherwise the longest section the path is under. */
export function activeHref(nav: readonly { href: string }[], pathname: string, home = "/"): string | null {
  let best: string | null = null;
  for (const { href } of nav) {
    const hit = href === home ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
    if (hit && (best === null || href.length > best.length)) best = href;
  }
  return best;
}

const tab = (on: boolean) =>
  cn("inline-flex h-11 items-center border-b-2 px-3 text-sm", on ? "border-primary text-foreground font-semibold" : "text-muted-foreground hover:text-foreground border-transparent");

/**
 * The navigation: four sections and Gap Hunter, then the pages of the section the reader is in. Both rows wrap rather
 * than scroll, so a phone shows every section and every page of its section with nothing hidden past an edge.
 */
export function NavTabs() {
  const pathname = usePathname();
  const router = useRouter();
  const current = activeHref(NAV, pathname);
  const group: Group | null = NAV.find((n) => n.href === current)?.group ?? null;
  const pages = group === null || group === NEXT_PHASE ? [] : NAV.filter((n) => n.group === group);
  // While the console is known not to answer (or the browser has no network), a tab asks it first and goes only once
  // it answers: otherwise the router's fallback would load the browser's error page in place of the console.
  const guard = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!consoleUnreachable() && !browserOffline()) return;
    e.preventDefault();
    drawIfReachable(() => router.push(href));
  };
  return (
    <nav aria-label="Sections" className="-mb-px">
      <ul data-testid="nav-sections" className="flex flex-wrap gap-x-1">
        {GROUPS.map((g) => {
          const href = firstOf(g);
          const on = g === group;
          return (
            <li key={g}>
              <Link
                href={href}
                onClick={guard(href)}
                // The section the reader is in; the page itself is marked in the row below (or here, for Gap Hunter).
                aria-current={g === NEXT_PHASE && on ? "page" : on ? "true" : undefined}
                data-section={g}
                className={cn(tab(on), g === NEXT_PHASE && "gap-1.5")}
              >
                {g}
                {g === NEXT_PHASE ? <span className="border-border text-muted-foreground rounded-chip border px-1.5 py-0.5 text-[11px] font-medium">next phase</span> : null}
                <PendingMark />
              </Link>
            </li>
          );
        })}
      </ul>
      {pages.length > 0 ? (
        <ul data-testid="nav-pages" aria-label={`Pages in ${group}`} className="border-border flex flex-wrap gap-x-1 border-t">
          {pages.map((item) => (
            <li key={item.href}>
              <Link href={item.href} onClick={guard(item.href)} aria-current={item.href === current ? "page" : undefined} className={cn(tab(item.href === current), "h-10")}>
                {item.label}
                <PendingMark />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  );
}
