import { isStale, type Freshness } from "./freshness";
import type { Chip } from "./morning";
import { controlFreshness } from "./safety";
import { armingOf, switchHead, type AnswerAge, type Arming, type StandingRead } from "./standing-switch";

/**
 * Automatic arming as the morning page says it: from the Switch page's own reading (lib/standing-switch.ts), so that
 * the two pages never give two answers. `chip` is the Switch page's word; it is never green here, for it is not a
 * result of the night. `state` is what the words about a stop and what the owner is asked for rest on. `f` is the
 * answer's age at the draw.
 */
export function autoOf(read: StandingRead, nowMs: number): { state: Arming; chip: Chip; f: Freshness | null } {
  const f = read.ok && read.asOf !== null ? controlFreshness(read.asOf, new Date(nowMs)) : null;
  const age: AnswerAge = f === null || f.state === "unknown" ? "unknown" : isStale(f) ? "late" : "current";
  const { word, tone, unknown } = switchHead(read.view, age);
  return { state: armingOf(read.view, age), chip: { word, tone: tone === "good" ? "neutral" : tone, unknown }, f };
}
