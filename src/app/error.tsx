// Ported from trading-lab-research@96b66c09 dashboard/src/app/error.tsx; changes: the console's card, a retry that asks the server for a new draw, words that say the page is unknown, the owner controls, and a retry by itself on the page's refresh rhythm.
"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { ControlBarHost } from "@/components/client/control-bar-host";
import { controlPosting } from "@/components/client/control-outcome";
import { REFRESH_EVERY_MS } from "@/components/client/currency";
import { onDrawLanded } from "@/components/client/pending";
import { drawIfReachable } from "@/components/client/reach";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";

/**
 * A page whose own frame threw (a pane's throw is kept to that pane by PaneBoundary and never reaches this). Nothing
 * of the page is shown, so nothing here reads as a state of the desk. The owner controls are drawn here too: they
 * need no read, so a page that cannot be drawn never leaves the owner without a kill.
 *
 * It does not wait for a click. The header's timed refresh keeps running while this is shown, and each time one of
 * its draws arrives the page is tried again with it: when the page can be drawn, it is back by itself. No second
 * timer and no second refresh is started here, so nothing stacks. A try is skipped while a control dialog is open or
 * a control call is on its way: trying the page again redraws this screen, and a kill being typed or sent is never
 * taken out of the owner's hands. What the api answered is held outside the screen (client/control-outcome.ts), so
 * it is still said after every try, and when the page is back.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  useEffect(
    () =>
      onDrawLanded(() => {
        if (document.querySelector("dialog[open]") !== null || controlPosting()) return;
        startTransition(() => reset());
      }),
    [reset],
  );
  return (
    <>
      <Card role="alert" data-testid="page-error" className="border-warn">
        <CardTitle className="flex items-center gap-2">
          <TriangleAlert aria-hidden className="text-warn size-4 shrink-0" />
          This page could not be drawn
        </CardTitle>
        <p className="mt-2 text-sm">
          Nothing on it is known until it draws again: this is not an all-clear, and whether the other pages can be drawn is not known from here. The owner
          controls below still work.
          {error.digest ? <span className="font-mono"> Reference {error.digest}.</span> : null}
        </p>
        <p className="text-muted-foreground mt-2 text-sm" data-testid="page-error-retry">
          It is tried again by itself about every {REFRESH_EVERY_MS / 1000} s, and comes back when it can be drawn. Until then it stays unknown.
        </p>
        <p className="mt-3">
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
            Try again now
          </Button>
        </p>
      </Card>
      <ControlBarHost />
    </>
  );
}
