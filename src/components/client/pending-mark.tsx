"use client";

import { useLinkStatus } from "next/link";
import { useEffect } from "react";
import { navStarted } from "./pending";

/** Inside a `Link`: counts that link's navigation as pending for as long as it is. Draws nothing. */
export function PendingMark() {
  const { pending } = useLinkStatus();
  useEffect(() => (pending ? navStarted() : undefined), [pending]);
  return null;
}
