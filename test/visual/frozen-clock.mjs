// Loaded with `node --import` into the mock api and the console server of the visual run only
// (playwright.visual.config.ts): both read one fixed instant, so every time, age and session day the pages draw is the
// same on every run. Nothing under src/ knows about it; the console ships with the real clock.
//
// Only the wall clock stands still. Timers and performance.now() run as usual, so waits and timeouts still end.
const at = process.env.QD_VISUAL_AT;
const FROZEN = at ? Date.parse(at) : NaN;
if (!Number.isFinite(FROZEN)) throw new Error(`frozen-clock: QD_VISUAL_AT is not a time: ${at}`);

const RealDate = Date;
// A plain function, not a subclass: `Date.parse`, `Date.UTC` and `instanceof Date` stay exactly the real ones.
function FrozenDate(...args) {
  // `Date()` called without `new` gives a string of now.
  if (!new.target) return new RealDate(FROZEN).toString();
  return args.length === 0 ? new RealDate(FROZEN) : new RealDate(...args);
}
FrozenDate.prototype = RealDate.prototype;
FrozenDate.now = () => FROZEN;
FrozenDate.parse = RealDate.parse;
FrozenDate.UTC = RealDate.UTC;
globalThis.Date = FrozenDate;
