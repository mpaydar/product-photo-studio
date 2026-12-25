/**
 * One photo per press, however fast the seller's finger: taps while a photo is being saved, and for COOL_MS after
 * it, do nothing (tester, camera-5: 40 and 120 ms double taps gave two photos). And when the camera closes after a
 * photo, the taps still coming land on nothing for SWALLOW_MS, never on the button under where the shutter was
 * (sideways, the walk's next "Take photo" sat there and took the next shot under the wrong name).
 */
export const COOL_MS = 350;
export const SWALLOW_MS = 400;

export class ShutterGuard {
  private busy = false;
  private until = 0;

  /** Whether a press now takes a photo; if so, the guard is busy until done(). */
  press(now: number): boolean {
    if (this.busy || now < this.until) return false;
    this.busy = true;
    return true;
  }

  /** The photo was saved, or couldn't be: presses count again after the cool-off. */
  done(now: number) {
    this.busy = false;
    this.until = now + COOL_MS;
  }
}

const TAPS = ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "click"] as const;

/** Swallows every tap on the page for `ms` (the camera just closed under the finger). */
export function swallowTaps(ms = SWALLOW_MS, target: Pick<EventTarget, "addEventListener" | "removeEventListener"> | undefined = globalThis.window) {
  if (!target) return;
  const stop = (e: Event) => {
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
  };
  for (const k of TAPS) target.addEventListener(k, stop, { capture: true, passive: false });
  setTimeout(() => { for (const k of TAPS) target.removeEventListener(k, stop, { capture: true }); }, ms);
}
