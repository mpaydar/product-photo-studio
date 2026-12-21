export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  /** Names the gesture in progress, such as dragging one slider. */
  group?: string;
}

const LIMIT = 100;

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/**
 * Records a change. Returning the same value means nothing changed, so there is nothing to undo.
 * Changes with the same group, one after another, are undone together.
 */
export function change<T>(h: History<T>, next: T, group?: string): History<T> {
  if (next === h.present) return h;
  if (group !== undefined && group === h.group) return { ...h, present: next, future: [] };
  return { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [], group };
}

/** Ends a gesture, so the next change is its own step. */
export const endGroup = <T>(h: History<T>): History<T> => (h.group === undefined ? h : { ...h, group: undefined });

/** Changes every step, for something that isn't an edit, such as a finished background removal. */
export const mapHistory = <T>(h: History<T>, update: (value: T) => T): History<T> => ({
  ...h,
  past: h.past.map(update),
  present: update(h.present),
  future: h.future.map(update),
});

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (h.future.length === 0) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
