"use client";

import { CircleHelp, Zap } from "lucide-react";
import { armedNowWords, type ArmedNow } from "@/lib/armed-now";
import { useAgeS } from "./currency";

/**
 * That the desk is armed now, beside the state of automatic arming on the Switch page and on Morning: an icon and a
 * sentence. It counts on in the browser, so an arming that ends and a read that goes late are said without a new draw.
 */
export function ArmedNowLine({ read, stamp }: { read: ArmedNow | null; stamp: number }) {
  const { state, words } = armedNowWords(read, useAgeS(stamp));
  if (words === null) return null;
  const Icon = state === "armed" ? Zap : CircleHelp;
  return (
    <p data-testid="armed-now" data-armed={state} className={state === "armed" ? "mt-2 flex items-start gap-2 text-sm font-medium" : "text-warn mt-2 flex items-start gap-2 text-sm font-medium"}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={2.5} />
      <span className="min-w-0">{words}</span>
    </p>
  );
}
