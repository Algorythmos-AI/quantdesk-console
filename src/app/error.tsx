// Ported from trading-lab-research@96b66c09 dashboard/src/app/error.tsx; changes: the console's card, a retry, and words that say the page is unknown.
"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";

/**
 * A page whose own frame threw (a pane's throw is kept to that pane by PaneBoundary and never reaches this). Nothing
 * of the page is shown, so nothing here reads as a state of the desk.
 */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Card role="alert" data-testid="page-error" className="border-warn">
      <CardTitle className="flex items-center gap-2">
        <TriangleAlert aria-hidden className="text-warn size-4 shrink-0" />
        This page could not be drawn
      </CardTitle>
      <p className="mt-2 text-sm">
        Nothing on it is known until it draws again: this is not an all-clear. The other pages are unaffected.
        {error.digest ? <span className="font-mono"> Reference {error.digest}.</span> : null}
      </p>
      <p className="mt-3">
        <Button variant="outline" onClick={reset}>
          Try again
        </Button>
      </p>
    </Card>
  );
}
