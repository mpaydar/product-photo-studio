/** Zoom buttons live in the Erase panel while the zoom itself belongs to the stage; this connects the two. */
type Listener = (factor: number) => void;
const listeners = new Set<Listener>();

export const requestZoom = (factor: number) => {
  for (const listen of listeners) listen(factor);
};

export function onZoomRequest(listen: Listener) {
  listeners.add(listen);
  return () => void listeners.delete(listen);
}

/** Zoom the stage to these points, fractions of the photo: Check the edges shows each stretch in turn. */
type FocusListener = (points: [number, number][]) => void;
const focusListeners = new Set<FocusListener>();
export const requestFocus = (points: [number, number][]) => {
  for (const listen of focusListeners) listen(points);
};
export function onFocusRequest(listen: FocusListener) {
  focusListeners.add(listen);
  return () => void focusListeners.delete(listen);
}

/**
 * The view that puts a box (output pixels) in the middle, filling about 60% of the stage, at most 4x.
 * `fit` is the stage's scale at zoom 1; the view's x and y are its offsets from centred.
 */
export function focusView(box: { x: number; y: number; width: number; height: number }, out: { width: number; height: number }, area: { width: number; height: number }, fit: number) {
  const wanted = Math.min((area.width * 0.6) / Math.max(1, box.width * fit), (area.height * 0.6) / Math.max(1, box.height * fit));
  const zoom = Math.max(1, Math.min(4, wanted));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return { zoom, x: fit * zoom * (out.width / 2 - cx), y: fit * zoom * (out.height / 2 - cy) };
}
