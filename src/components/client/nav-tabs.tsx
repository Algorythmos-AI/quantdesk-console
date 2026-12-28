// Ported from trading-lab-research@96b66c09 dashboard/src/components/client/nav-tabs.tsx (NAV, activeHref, the scrolling tab row); changes: QuantDesk's pages grouped into sections with a row of the section's pages, rows that wrap instead of scroll, one desk, and each link counts its own pending navigation.
"use client";

import { ChartColumn, House, Moon, Server, SlidersHorizontal, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { browserOffline } from "@/lib/control-form";
import { cn } from "@/lib/utils";
import { PendingMark } from "./pending-mark";
import { consoleUnreachable, drawIfReachable } from "./reach";

/** The pages, in order, each under its place. Today was at the front address before Home; Morning's leads to Home. */
export const NAV = [
  { href: "/", label: "Home", group: "Home" },
  { href: "/radar", label: "Radar", group: "Home" },
  { href: "/last-night", label: "Last night", group: "Last night" },
  { href: "/trades", label: "Trades", group: "Scorecard" },
  { href: "/switch", label: "Switch", group: "Controls" },
  { href: "/live", label: "Live", group: "Controls" },
  { href: "/today", label: "Today", group: "Controls" },
  { href: "/risk", label: "Risk", group: "Controls" },
  { href: "/operations", label: "Operations", group: "System" },
  { href: "/host", label: "Host", group: "System" },
  { href: "/engineering", label: "Engineering", group: "System" },
  { href: "/options", label: "Options", group: "System" },
  { href: "/calendar", label: "Calendar", group: "System" },
  { href: "/readiness", label: "Readiness", group: "System" },
  { href: "/tca", label: "TCA", group: "System" },
  { href: "/drift", label: "Drift", group: "System" },
  { href: "/research", label: "Research", group: "System" },
  // Not deployed in this phase (plan revision 5): last, and labelled so.
  { href: "/gap-hunter", label: "Gap Hunter", group: "System" },
] as const;

/** The five places, in order, each leading to its first page. */
export const GROUPS = ["Home", "Last night", "Scorecard", "Controls", "System"] as const;
type Group = (typeof GROUPS)[number];
const ICON: Record<Group, LucideIcon> = { Home: House, "Last night": Moon, Scorecard: ChartColumn, Controls: SlidersHorizontal, System: Server };
const NEXT_PHASE = "/gap-hunter";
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

/** On a phone the place's icon stands over its name, and the mark of the current one is at the bar's top edge. */
const place = (on: boolean) =>
  cn(
    "inline-flex min-h-11 items-center justify-center gap-1.5 text-xs sm:border-b-2 sm:px-3 sm:text-sm max-sm:min-h-14 max-sm:w-full max-sm:flex-col max-sm:gap-0.5 max-sm:border-t-2",
    on ? "border-primary text-foreground font-semibold" : "text-muted-foreground hover:text-foreground border-transparent",
  );

/**
 * The navigation: the five places, then the pages of the place the reader is in where it has more than one. On a phone
 * the places stay at the foot of the screen, under the thumb; the layout keeps the end of every page clear of them. The
 * pages wrap rather than scroll, so nothing is hidden past an edge.
 */
export function NavTabs() {
  const pathname = usePathname();
  const router = useRouter();
  const current = activeHref(NAV, pathname);
  const group: Group | null = NAV.find((n) => n.href === current)?.group ?? null;
  const under = NAV.filter((n) => n.group === group);
  const pages = under.length > 1 ? under : [];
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
      <ul data-testid="nav-sections" className="flex flex-wrap gap-x-1 max-sm:border-border max-sm:bg-card max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-30 max-sm:grid max-sm:grid-cols-5 max-sm:gap-0 max-sm:border-t max-sm:pb-[env(safe-area-inset-bottom)]">
        {GROUPS.map((g) => {
          const href = firstOf(g);
          const on = g === group;
          const Icon = ICON[g];
          return (
            <li key={g}>
              {/* The place the reader is in; where it has more pages than one, the page itself is marked in the row below. */}
              <Link href={href} onClick={guard(href)} aria-current={on ? (pages.length > 0 ? "true" : "page") : undefined} data-section={g} className={place(on)}>
                <Icon aria-hidden className="size-5 sm:size-4" />
                {g}
                <PendingMark />
              </Link>
            </li>
          );
        })}
      </ul>
      {pages.length > 0 ? (
        <ul data-testid="nav-pages" aria-label={`Pages in ${group}`} className="border-border flex flex-wrap gap-x-1 sm:border-t">
          {pages.map((item) => (
            <li key={item.href}>
              <Link href={item.href} onClick={guard(item.href)} aria-current={item.href === current ? "page" : undefined} className={cn(tab(item.href === current), "h-10")}>
                {item.label}
                {item.href === NEXT_PHASE ? <span className="border-border text-muted-foreground rounded-chip ml-1.5 border px-1.5 py-0.5 text-[11px] font-medium">next phase</span> : null}
                <PendingMark />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  );
}
