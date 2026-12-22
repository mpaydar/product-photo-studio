/** A finger's path from where it went down to where it lifted. */
export interface Track {
  dx: number;
  dy: number;
  /** In ms. */
  time: number;
}

/** At least this far across, and mostly across, so a scroll or a slow drag never changes the photo. */
export const SWIPE_MIN = 60;
const SWIPE_MAX_MS = 600;

/** -1 for the previous photo (finger moved right), 1 for the next (moved left), or nothing. */
export function swipeStep({ dx, dy, time }: Track): -1 | 1 | undefined {
  if (time > SWIPE_MAX_MS || Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < 2 * Math.abs(dy)) return undefined;
  return dx < 0 ? 1 : -1;
}
