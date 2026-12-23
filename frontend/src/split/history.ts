import type { Box } from "./geometry";

/** Undo and redo for the list of boxes. Every change is one step; a drag is one step. */
export interface Review {
  boxes: Box[];
  selected: string[];
  past: Box[][];
  future: Box[][];
}

const LIMIT = 100;

export const start = (boxes: Box[]): Review => ({ boxes, selected: [], past: [], future: [] });

/** Commits a change as one undo step. A change that leaves the boxes the same adds none. */
export function commit(r: Review, boxes: Box[], selected = r.selected): Review {
  const keep = selected.filter((id) => boxes.some((b) => b.id === id));
  if (boxes === r.boxes) return { ...r, selected: keep };
  return { boxes, selected: keep, past: [...r.past, r.boxes].slice(-LIMIT), future: [] };
}

export function undo(r: Review): Review {
  const prev = r.past[r.past.length - 1];
  if (!prev) return r;
  return { boxes: prev, selected: r.selected.filter((id) => prev.some((b) => b.id === id)), past: r.past.slice(0, -1), future: [r.boxes, ...r.future] };
}

export function redo(r: Review): Review {
  const next = r.future[0];
  if (!next) return r;
  return { boxes: next, selected: r.selected.filter((id) => next.some((b) => b.id === id)), past: [...r.past, r.boxes], future: r.future.slice(1) };
}

/** Selects one box, or adds/removes it from the selection (for Merge). */
export const toggle = (r: Review, id: string, add: boolean): Review => ({
  ...r,
  selected: add ? (r.selected.includes(id) ? r.selected.filter((s) => s !== id) : [...r.selected, id]) : [id],
});
