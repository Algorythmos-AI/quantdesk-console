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

/** A state as an icon and a word together: colour is never the only thing that says it. */
export function Badge({ tone, unknown, children, className }: { tone: Tone; unknown?: boolean; children: React.ReactNode; className?: string }) {
  const { cls, Icon } = LOOK[tone];
  const I = unknown ? CircleHelp : Icon;
  return (
    <span data-slot="badge" data-tone={tone} className={cn("inline-flex min-h-6 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold", cls, className)}>
      <I aria-hidden className="size-3.5 shrink-0" strokeWidth={3} />
      {children}
    </span>
  );
}
