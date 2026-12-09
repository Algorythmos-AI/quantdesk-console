// Ported from trading-lab-research@96b66c09 dashboard/src/components/client/pane-boundary.tsx; changes: the console's card and button, and its wording; a pane that failed tries again when a new server draw arrives (its `stamp`).
"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { Component, startTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { drawIfReachable } from "./reach";

interface CatchProps {
  children: ReactNode;
  stamp: number | undefined;
  fallback: (reset: () => void) => ReactNode;
}

/** The class React needs to catch a render error; everything a reader sees is in PaneBoundary below. */
class Catch extends Component<CatchProps, { failed: boolean; stamp: number | undefined }> {
  override state = { failed: false, stamp: this.props.stamp };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  /** A new server draw has arrived: what failed on the old one is tried again with the new one. */
  static getDerivedStateFromProps(props: CatchProps, state: { failed: boolean; stamp: number | undefined }) {
    return props.stamp === state.stamp ? null : { failed: false, stamp: props.stamp };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: false })) : this.props.children;
  }
}

/**
 * Keeps one pane's failure to that pane. If drawing `children` throws, in the browser or on the server, this pane
 * says in words that it could not be drawn, and every other pane keeps working: the safety panel and the owner
 * controls stay on the page. A pane that could not be drawn is unknown, never "nothing there".
 *
 * `stamp` is the server's stamp of the draw (lib/stamp.ts). When a later draw brings a new one the pane is drawn
 * again from it, so a pane that failed once does not stay failed after the cause is gone.
 *
 * A pane that reads from the api is wrapped as `Pane` (components/pane.tsx): this boundary around a Suspense. The
 * Suspense is what lets the server send the rest of the page when this pane throws or is slow.
 *
 * `inline` is for a small part inside the frame (`Late`): the same boundary, with a few words where a card cannot go.
 */
export function PaneBoundary({ name, stamp, inline, children }: { name: string; stamp?: number; inline?: boolean; children: ReactNode }) {
  const router = useRouter();
  return (
    <Catch
      stamp={stamp}
      fallback={(reset) =>
        inline ? (
          // A small part inside the frame (a badge in a title): a few words in its place, and the next draw tries it again.
          <span role="alert" data-testid="part-error" data-pane={name} className="text-warn inline-flex items-center gap-1 text-xs font-semibold">
            <TriangleAlert aria-hidden className="size-3 shrink-0" />
            {name}: unknown, it could not be drawn
          </span>
        ) : (
        <Card role="alert" data-testid="pane-error" data-pane={name} className="border-warn">
          <div className="flex flex-wrap items-start gap-3">
            <TriangleAlert aria-hidden className="text-warn mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-semibold">{name}: unknown. This part of the page could not be drawn.</p>
              <p className="text-muted-foreground text-sm">Nothing is known from it until it draws again. The owner controls still work.</p>
            </div>
            <Button
              variant="outline"
              onClick={() =>
                // Only once the console answers: a refresh that cannot reach it would load the browser's error page.
                drawIfReachable(() =>
                  startTransition(() => {
                    router.refresh();
                    reset();
                  }),
                )
              }
            >
              Try again
            </Button>
          </div>
        </Card>
        )
      }
    >
      {children}
    </Catch>
  );
}
