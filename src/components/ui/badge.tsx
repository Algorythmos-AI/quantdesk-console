import { Check, CircleHelp, Info, Minus, TriangleAlert, X, type LucideIcon } from "lucide-react";
import type { Tone } from "@/lib/safety";
import { cn } from "@/lib/utils";

const LOOK: Record<Tone, { cls: string; Icon: LucideIcon }> = {
  good: { cls: "bg-good-bg text-good border-good", Icon: Check },
  warn: { cls: "bg-warn-bg text-warn border-warn", Icon: TriangleAlert },
  bad: { cls: "bg-bad-bg text-bad border-bad", Icon: X },
  info: { cls: "bg-info-bg text-info border-info", Icon: Info },
  neutral: { cls: "bg-muted text-muted-foreground border-border", Icon: Minus },
};

const SIZE = {
  sm: { box: "min-h-6 gap-1 px-2 py-0.5 text-xs", icon: "size-3.5" },
  md: { box: "min-h-8 gap-1.5 px-2.5 py-1 text-sm", icon: "size-4" },
} as const;

/**
 * A state as an icon and a word together: colour is never the only thing that says it. The one way the console says a
 * state, in two sizes: `sm` inside a line or a tile (the default), `md` where the state leads a card.
 */
export function Badge({ tone, unknown, size = "sm", children, className }: { tone: Tone; unknown?: boolean; size?: keyof typeof SIZE; children: React.ReactNode; className?: string }) {
  const { cls, Icon } = LOOK[tone];
  const I = unknown ? CircleHelp : Icon;
  return (
    <span data-slot="badge" data-tone={tone} data-size={size} className={cn("rounded-chip inline-flex items-center border font-semibold", SIZE[size].box, cls, className)}>
      <I aria-hidden className={cn("shrink-0", SIZE[size].icon)} strokeWidth={3} />
      {children}
    </span>
  );
}
