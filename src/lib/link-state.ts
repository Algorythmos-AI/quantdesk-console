// What the header's live link says (components/client/live-link.tsx), worked out from what it knows. The browser's
// own word on its network is control-form.ts's (`browserOffline`): that file imports nothing, for the last-resort screen.

export { browserOffline } from "./control-form";

export type LinkState = "offline" | "stalled" | "silent" | "degraded" | "live" | "connecting" | "reconnecting";

/**
 * The live link's state. Offline comes first: with no network nothing on the page is being updated, whatever the
 * stream said last (an open stream may not notice for a while that the network is gone).
 */
export function linkState(k: { offline: boolean; stalled: boolean; silent: boolean; conn: "connecting" | "live" | "reconnecting"; dropping: boolean }): LinkState {
  if (k.offline) return "offline";
  if (k.stalled) return "stalled";
  if (k.silent) return "silent";
  return k.conn === "live" && k.dropping ? "degraded" : k.conn;
}

export const LINK_WORDS: Record<LinkState, string> = {
  offline: "Offline: nothing on this page is being updated",
  stalled: "Updates stalled, retrying",
  silent: "Updates silent, retrying",
  degraded: "Live updates on, some events not shown",
  live: "Live updates on",
  connecting: "Connecting",
  reconnecting: "Updates paused, retrying",
};
