import type { LucideIcon } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <section className={cn("surface border-border rounded-card border p-4", className)} {...props} />;
}
/** A card's heading. An icon, when given, is decoration beside the words: it is hidden from a screen reader. */
export function CardTitle({ className, icon: Icon, children, ...props }: React.HTMLAttributes<HTMLHeadingElement> & { icon?: LucideIcon }) {
  return (
    <h2 className={cn("text-base font-semibold", Icon && "flex items-center gap-2", className)} {...props}>
      {Icon ? <Icon aria-hidden className="text-muted-foreground size-4 shrink-0" /> : null}
      {children}
    </h2>
  );
}
