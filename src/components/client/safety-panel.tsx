"use client";

import { CircleHelp, OctagonX, ShieldCheck, ShieldMinus, TriangleAlert, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Explain } from "@/components/ui/explain";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { describeAge } from "@/lib/freshness";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { ageSafetyView, bareWords, type SafetyView, type Tone } from "@/lib/safety";
import { NOT_CURRENT_AFTER_S, useAgeS } from "./currency";

const OVERALL: Record<SafetyView["overall"] | "held_idle" | "not_current" | "rereading", { tone: Tone; word: string; line: string }> = {
  rereading: { tone: "warn", word: "Being read again", line: "What is shown is the last answer, from before this page was opened. It is not an all-clear until the new answer is in." },
  on: { tone: "bad", word: "A switch is on", line: "At least one kill or latch is in force." },
  unprotected: { tone: "bad", word: "Position not protected", line: "A position is not fully protected at the broker." },
  unknown: { tone: "warn", word: "Not known", line: "At least one source is missing or in dispute. This is not an all-clear." },
  degraded: { tone: "warn", word: "Execution reports a problem", line: "No kill or latch is on, but execution's own health is not ok (for example the broker and its journal disagree). The tile says which. This is not an all-clear." },
  stale: { tone: "warn", word: "A source is late", line: "No switch reads on, but a source is late, so this may no longer hold." },
  held: { tone: "warn", word: "Entries held", line: "Execution holds new entries on an armed account while the market is open, or not known to be closed. No kill is set: each held engine's tile says why." },
  held_idle: { tone: "neutral", word: "Held, not trading", line: "Execution holds new entries, but the account is not armed or the market is closed, so no trade is missed. No kill is set." },
  clear: { tone: "good", word: "All clear", line: "Every switch reads off from a fresh source." },
  not_current: { tone: "warn", word: "Not current", line: "This page has stopped refreshing, so none of it can be trusted as the present state. Reload it." },
};

// The verdict's frame: its icon and tint repeat the word in it, never stand in for it. A verdict that is not known
// carries the question mark, as every unknown badge does.
const VERDICT_ICON: Record<Tone, LucideIcon> = { good: ShieldCheck, warn: TriangleAlert, bad: OctagonX, info: CircleHelp, neutral: ShieldMinus };
const VERDICT_BOX: Record<Tone, string> = {
  good: "border-good/40 bg-good-bg/50",
  warn: "border-warn/50 bg-warn-bg/60",
  bad: "border-bad/60 bg-bad-bg/70",
  info: "border-info/40 bg-info-bg/50",
  neutral: "border-border bg-inset",
};
const VERDICT_ICON_BOX: Record<Tone, string> = { good: "bg-good text-card", warn: "bg-warn text-card", bad: "bg-bad text-card", info: "bg-info text-card", neutral: "bg-muted text-muted-foreground" };

// The safety view as last read, with the stamp of the draw it came with. It is kept outside any component, like the
// control bar's lists: the card is on the page at once and is never replaced or taken off by a read that is slow, has
// failed or could not be drawn. `view` null: the desk was read but the switches could not be worked out from it.
type Held = { view: SafetyView | null; stamp: number };
let held: Held | null = null;
const listeners = new Set<() => void>();
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Hands the safety view of the latest draw to the card. Draws nothing. */
export function SafetySync({ view, stamp }: Held) {
  // Before the browser paints: the card never shows the draw before this one beside the panes of this one.
  useLayoutEffect(() => {
    held = { view, stamp };
    for (const fn of [...listeners]) fn();
  }, [view, stamp]);
  return null;
}

/**
 * The inside of the safety card. Before anything has been read it says so, in words and never as an all-clear. After
 * that it shows the last view read, at its true age: a page whose reads have stopped answering keeps the last known
 * switches on screen, turning late and then "not current", and a switch that is on stays shown.
 *
 * `stamp` is the stamp of the draw this card belongs to. While the view it holds is from an earlier draw (a page
 * just opened whose own read is not in yet), an "all clear" is not repeated: the card says it is being read again.
 */
export function SafetyPanelHost({ stamp, compact = false }: { stamp: number; compact?: boolean }) {
  const h = useSyncExternalStore(subscribe, () => held, () => null);
  if (h === null) {
    return (
      <p role="status" data-testid="safety-reading" className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="warn" unknown>
          Being read
        </Badge>
        <span className="text-muted-foreground">No switch is known yet. This is not an all-clear. The owner controls work without it.</span>
      </p>
    );
  }
  if (h.view === null) {
    return (
      <p role="alert" data-testid="safety-panel" data-overall="unknown" className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="warn" unknown>
          Not known
        </Badge>
        <span className="text-muted-foreground">The switches could not be worked out from what was read. This is not an all-clear. The owner controls still work.</span>
      </p>
    );
  }
  return <SafetyPanel view={h.view} stamp={h.stamp} earlier={h.stamp !== stamp} compact={compact} />;
}

/**
 * The unprotected positions in a sentence, and what the switches read beside them: never "off" unless all of them are,
 * nor from an earlier draw (`earlier`), whose answer about the switches is being asked for again.
 */
function unprotectedLine(v: SafetyView, earlier: boolean): string {
  const said = bareWords(v.unprotectedCount, v.partlyCount, v.unprotectedLate);
  if (v.overall === "on") return said;
  if (earlier) return `${said} The switches are being read again.`;
  const strays = v.unlistedCount > 0 ? ` ${unlistedWords(v)}` : "";
  // A position of another engine whose stop is not confirmed, or a count that was not sent.
  const unconfirmed = v.tiles.some((t) => t.kind === "protect" && t.on === null && !t.unlisted) ? " Not every position's stop is known: the tiles say why." : "";
  const also = `${strays}${unconfirmed}`;
  return `${said}${also} ${v.switchesClear ? "Every switch reads off." : "The switches are not all clear either: the tiles say which."}`;
}

/** The positions no engine lists, in a sentence: in the past tense from a source that is late. */
function unlistedWords(v: SafetyView): string {
  const n = v.unlistedCount === 1 ? "1 position" : `${v.unlistedCount} positions`;
  return v.unlistedLate ? `When last heard, the broker held ${n} that no engine listed.` : `The broker holds ${n} that no engine lists.`;
}

/**
 * The line when those positions are all that is not known. An engine's own exit can look like this for up to a minute,
 * so it says so while the source is current; and it says what else is wrong, which this word would otherwise hide.
 */
function unlistedLine(v: SafetyView, earlier: boolean): string {
  const it = v.unlistedCount === 1 ? "it" : "them";
  return [
    unlistedWords(v),
    `Whether a stop protects ${it} is not known.`,
    earlier ? "This is the last answer, and it is being read again." : v.strayConfirmed ? "Execution has confirmed a position it cannot account for: check at the broker now." : v.unlistedLate ? "Check at the broker." : `${v.unlistedCount === 1 ? "It may be one" : "They may be some"} an engine has just closed, which clears within about a minute: if this stays, check at the broker.`,
    v.tiles.some((t) => t.degraded) ? "Execution also reports a problem: the tile says which." : null,
    !v.unlistedLate && v.sources.some((s) => s.stale) ? "Another source is late, so what it says may no longer hold." : null,
    v.heldCount > 0 ? "New entries are also held: the tile says why." : null,
    "This is not an all-clear.",
  ].filter(Boolean).join(" ");
}

/**
 * The safety tiles: three states, never colour alone, and never "all clear" while a source is stale, unknown or in
 * dispute (#707), nor once the page itself has stopped being redrawn. The sources' ages count on in the browser. A "switch is on" stays shown: a stopped page
 * never hides a kill, it only stops claiming that nothing is wrong.
 */
export function SafetyPanel({ view: drawn, stamp, earlier = false, compact = false }: { view: SafetyView; stamp: number; earlier?: boolean; compact?: boolean }) {
  const age = useAgeS(stamp);
  // Every source is as old as the server found it plus the time since: one that passes its limit here turns late here.
  const view = ageSafetyView(drawn, age);
  const stalled = age > NOT_CURRENT_AFTER_S;
  // A switch that is on, a position without a stop, or a state already unknown, is shown as it is. Anything that vouches for the desk is not
  // repeated from an earlier draw or from a page that has stopped being redrawn.
  const word = view.overall === "held" && !view.heldUrgent ? "held_idle" : view.overall;
  const overall = view.overall === "on" || view.overall === "unprotected" ? view.overall : stalled ? "not_current" : earlier && view.overall !== "unknown" ? "rereading" : word;
  // Held with no account armed: the arm tiles are all read and all off, so the sentence says which of the two it is.
  const noneArmed = view.tiles.some((t) => t.kind === "arm") && view.tiles.filter((t) => t.kind === "arm").every((t) => t.on === false);
  const base = overall === "held_idle" && noneArmed ? { ...OVERALL.held_idle, line: "Execution holds new entries, but no account is armed, so no trade is missed. No kill is set: each held tile says why." } : OVERALL[overall];
  const o =
    overall === "unknown" && view.onlyUnlisted
      ? { ...base, line: unlistedLine(view, earlier) }
      : view.unprotectedCount === 0
        ? base
        : overall === "unprotected"
          ? { ...base, line: unprotectedLine(view, earlier) }
          : overall === "on"
            ? { ...base, line: `${base.line} ${unprotectedLine(view, earlier)}` }
            : base;
  // An engine's own page reads at a glance: while entries are only held, the word stays in view and the why folds
  // behind Explain. Today, with the full card, keeps every sentence open.
  const foldWhy = compact && (overall === "held" || overall === "held_idle");
  const unknown = overall === "unknown" || overall === "not_current" || overall === "rereading";
  // A switch that reads plainly off from a fresh source folds into a chip; anything else keeps its whole tile, reason
  // and all. On a page that is not current, or being read again, nothing folds: every switch keeps its tile.
  // Where a position no engine lists is the only thing not known, the switches were all read, so they fold as usual and
  // that one tile stands out.
  const folds = !unknown || (overall === "unknown" && view.onlyUnlisted && !earlier && !stalled);
  const quiet = (t: SafetyView["tiles"][number]) => folds && !(earlier && overall === "unprotected") && t.tone === "good" && t.on === false && !t.detail;
  const loud = view.tiles.filter((t) => !quiet(t));
  const calm = view.tiles.filter(quiet);
  const dim = stalled || overall === "rereading" || (earlier && overall === "unprotected") ? "opacity-60" : "";
  const Icon = unknown ? CircleHelp : VERDICT_ICON[o.tone];
  return (
    <div data-testid="safety-panel" data-overall={overall}>
      <div className={cn("rounded-card flex items-start gap-3 border p-3", VERDICT_BOX[o.tone])}>
        <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-lg sm:size-11", VERDICT_ICON_BOX[o.tone])}>
          <Icon className="size-5 sm:size-6" strokeWidth={2.5} />
        </span>
        <p className="min-w-0">
          <span data-verdict className="block text-lg leading-6 font-semibold tracking-tight sm:text-xl sm:leading-7">{o.word}</span>
          {foldWhy ? null : <span className="text-muted-foreground mt-0.5 block text-sm">{o.line}</span>}
        </p>
      </div>
      {foldWhy ? (
        <Explain summary="Why entries are held" className="mt-2">
          <p className="text-muted-foreground text-sm">{o.line}</p>
        </Explain>
      ) : null}
      {loud.length > 0 ? (
        <ul className={cn("mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3", dim)}>
          {loud.map((t) => (
            <li key={t.key} data-testid={`tile-${t.key}`} data-on={String(t.on)} className="border-border bg-inset rounded-card border p-3">
              <p className="eyebrow">{t.label}</p>
              <p className="mt-1.5">
                <Badge tone={t.tone} unknown={t.on === null} size="md">
                  {t.word}
                </Badge>
              </p>
              {t.detail && foldWhy && t.held ? (
                <Explain summary="Why" className="mt-1.5">
                  <p className="text-muted-foreground text-xs">{t.detail}</p>
                </Explain>
              ) : t.detail ? (
                <p className="text-muted-foreground mt-1.5 text-xs">{t.detail}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {/* Compact (an engine's own page): the quiet switches are a count, and the card's full list and its sources are
          on Today. Anything on, late, unknown or with a reason keeps its tile above, as everywhere. */}
      {compact ? (
        <p data-testid="safety-compact" className={cn("text-muted-foreground mt-3 text-sm", dim)}>
          {calm.length > 0 ? `${calm.length} other ${calm.length === 1 ? "switch" : "switches"} off, from fresh sources. ` : null}
          <Link href="/today" className="text-primary underline">All switches on Today</Link>
        </p>
      ) : calm.length > 0 ? (
        <ul aria-label="Switches that read off" className={cn("mt-3 flex flex-wrap gap-1.5", dim)}>
          {calm.map((t) => (
            <li key={t.key} data-testid={`tile-${t.key}`} data-on={String(t.on)} className="border-border bg-inset rounded-chip inline-flex items-center gap-1.5 border py-0.5 pr-0.5 pl-2 text-xs">
              <span className="text-muted-foreground">{t.label}</span>
              <Badge tone={t.tone}>{t.word}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {compact ? null : (
      <p className="text-muted-foreground mt-3 text-xs">
        Sources:{" "}
        {view.sources.map((s, i) => (
          <span key={s.key}>
            {i > 0 ? " · " : ""}
            {s.label} {s.state === "read" ? (s.fresh && s.fresh.state !== "unknown" ? describeAge(s.fresh.ageS) : "read, age unknown") : s.state === "no_data" ? "none sent yet" : "unreadable"}
            {s.stale ? " (late)" : ""}
          </span>
        ))}
      </p>
      )}
    </div>
  );
}
