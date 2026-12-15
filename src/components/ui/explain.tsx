import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The longer words behind a figure or a state, folded away until asked for. A native disclosure: it opens with a key or
 * a tap, needs no script, and its text is still in the page for a search or a screen reader that lists it.
 */
export function Explain({ summary = "Explain", open, children, className }: { summary?: React.ReactNode; open?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <details data-slot="explain" open={open} className={cn("group", className)}>
      <summary className="text-primary inline-flex min-h-6 cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 transition-transform group-open:rotate-90" />
        {summary}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
