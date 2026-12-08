import { cache } from "react";

/**
 * The server's time at this draw: one value for every part of one draw (a page load or a refresh), a new one for the
 * next. The browser parts take it as their `stamp`: they count their ages from the moment the browser first saw that
 * draw, and a pane that could not be drawn tries again when a draw with a new stamp arrives.
 */
export const stampNow = cache((): number => Date.now());
