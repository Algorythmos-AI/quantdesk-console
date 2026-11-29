/** The server's time at this render. Used only as a React `key`, so client panels remount (age zero) on every redraw. */
export function stampNow(): number {
  return Date.now();
}
