import type { ReactNode } from "react";

/** A wide table pans inside a named, keyboard-reachable region (axe: scrollable-region-focusable). */
export function ScrollBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="border-border overflow-x-auto rounded-md border">
      {children}
    </div>
  );
}
