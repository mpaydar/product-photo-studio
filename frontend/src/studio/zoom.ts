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
