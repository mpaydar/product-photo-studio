/** A finger's path from where it went down to where it lifted. */
export interface Track {
  dx: number;
  dy: number;
  /** In ms. */
  time: number;
}

/** Sideways travel that always counts. */
export const SWIPE_MIN = 60;
/** A shorter flick counts when it is this fast, in px per ms, and at least FLICK_MIN long. */
const FLICK_SPEED = 0.5;
const FLICK_MIN = 20;

/** -1 for the previous photo (finger moved right), 1 for the next (moved left), or nothing. Mostly sideways only. */
export function swipeStep({ dx, dy, time }: Track): -1 | 1 | undefined {
  const across = Math.abs(dx);
  if (across <= Math.abs(dy)) return undefined;
  const flick = across >= FLICK_MIN && across / Math.max(1, time) >= FLICK_SPEED;
  if (across < SWIPE_MIN && !flick) return undefined;
  return dx < 0 ? 1 : -1;
}
