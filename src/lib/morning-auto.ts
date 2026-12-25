import { isStale, type Freshness } from "./freshness";
import type { AutoArming, Chip } from "./morning";
import { controlFreshness } from "./safety";
import { switchHead, type AnswerAge, type StandingRead } from "./standing-switch";

/**
 * Automatic arming as the morning page says it: from the Switch page's own reading (lib/standing-switch.ts), so that
 * the two pages never give two answers. `chip` is the Switch page's word, null when the api does not serve it; it is
 * never green here, for it is not a result of the night. `state` is what the words about a stop rest on: an answer
 * that is late, or of no known age, may no longer hold, so there it is not known. `f` is the answer's age at the draw.
 */
export function autoOf(read: StandingRead, nowMs: number): { state: AutoArming; chip: Chip | null; f: Freshness | null } {
  if (read.ok && read.notServed) return { state: "not_served", chip: null, f: null };
  const f = read.ok && read.asOf !== null ? controlFreshness(read.asOf, new Date(nowMs)) : null;
  const age: AnswerAge = f === null || f.state === "unknown" ? "unknown" : isStale(f) ? "late" : "current";
  const { word, tone, unknown } = switchHead(read.view, age);
  return { state: age === "current" ? read.view.state : "not_known", chip: { word, tone: tone === "good" ? "neutral" : tone, unknown }, f };
}
