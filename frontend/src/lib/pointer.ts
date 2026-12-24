/**
 * Keeps a pointer's moves coming to this element. Some pointers can't be captured (a pen or finger the browser
 * has already let go of, or one a script made); the gesture still works without it, so it must never stop the tap.
 */
export function capture(element: Element | null | undefined, pointerId: number) {
  try {
    element?.setPointerCapture(pointerId);
  } catch {
    // Not capturable: moves outside the element are missed, nothing else
  }
}
