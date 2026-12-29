import { nyStamp } from "./ny";
import type { KillOnFile } from "./types";

/**
 * Why a clear (or a lower) may not be sent now, or null when it may. It names the one kill the dialog showed (`shown`),
 * and the api clears nothing else. "not_known": there is none to name: nothing was read, the api is one that does not
 * say, or the file cannot be told apart. "changed": a newer read holds another kill (`now`), the same level set again
 * included; it is asked here so that no one-time code is used up on it.
 */
export function clearRefusal(shown: KillOnFile | null, now: KillOnFile | null): "not_known" | "changed" | null {
  if (shown === null || shown.id === null) return "not_known";
  return now !== null && (now.id !== shown.id || now.state !== shown.state) ? "changed" : null;
}

/** The kill on one file, in words. */
export function killOnFileWords(k: KillOnFile): string {
  if (k.id === "none" && k.otherwiseInForce) return "There is no kill file here to clear, and yet a kill is in force: something in the kill folder is no kill file, and that counts as a kill. Clearing changes nothing; it is taken away on the host.";
  if (k.id === "none") return "No kill is set here: clearing changes nothing.";
  if (k.unreadable) return "The kill file here cannot be read; it counts as kill 1.";
  const by = k.actor ? ` by ${k.actor}` : "";
  const at = k.ts && Number.isFinite(Date.parse(k.ts)) ? ` at ${nyStamp(k.ts)}` : "";
  return `Kill ${k.state ?? "not known"}, set${by}${at}${k.reason_code ? `, reason ${k.reason_code}` : ""}.`;
}
