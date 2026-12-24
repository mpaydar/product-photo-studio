import { mergeBoxes, type Box, type Size } from "./geometry";

/** Undo and redo for the list of boxes. Every change is one step; a drag is one step. */
export interface Review {
  boxes: Box[];
  selected: string[];
  past: Box[][];
  future: Box[][];
  /** The next box number to hand out. Never reused, never changed by moving or deleting. */
  next: number;
  /** When the last nudge happened (ms), so a burst of key presses is one Undo step. */
  burstAt?: number;
}

const LIMIT = 100;

export const start = (boxes: Box[], next = boxes.reduce((m, b) => Math.max(m, b.num ?? 0), 0) + 1): Review => ({ boxes, selected: [], past: [], future: [], next });

/** Commits a change as one undo step. A change that leaves the boxes the same adds none. */
export function commit(r: Review, boxes: Box[], selected = r.selected): Review {
  const keep = selected.filter((id) => boxes.some((b) => b.id === id));
  if (boxes === r.boxes) return { ...r, selected: keep };
  return { ...r, boxes, selected: keep, burstAt: undefined, past: [...r.past, r.boxes].slice(-LIMIT), future: [] };
}

export function undo(r: Review): Review {
  const prev = r.past[r.past.length - 1];
  if (!prev) return r;
  return { ...r, burstAt: undefined, boxes: prev, selected: r.selected.filter((id) => prev.some((b) => b.id === id)), past: r.past.slice(0, -1), future: [r.boxes, ...r.future] };
}

export function redo(r: Review): Review {
  const next = r.future[0];
  if (!next) return r;
  return { ...r, burstAt: undefined, boxes: next, selected: r.selected.filter((id) => next.some((b) => b.id === id)), past: [...r.past, r.boxes], future: r.future.slice(1) };
}

/** Selects one box, or adds/removes it from the selection (for Merge). */
export const toggle = (r: Review, id: string, add: boolean): Review => ({
  ...r,
  selected: add ? (r.selected.includes(id) ? r.selected.filter((s) => s !== id) : [...r.selected, id]) : [id],
});

export const BURST_MS = 600;

/** A keyboard nudge. Presses with no gap over 600 ms share one Undo step. */
export function nudge(r: Review, boxes: Box[], now: number): Review {
  const joins = r.burstAt !== undefined && now - r.burstAt <= BURST_MS && r.past.length > 0;
  if (!joins) return { ...commit(r, boxes), burstAt: now };
  return { ...r, boxes, burstAt: now, future: [] };
}

/** Adds a drawn box with the next number. Nothing is selected afterwards. */
export const addBox = (r: Review, b: Box): Review => ({ ...commit(r, [...r.boxes, { ...b, num: r.next }], []), next: r.next + 1 });

/** Merge needs 2 or more selected boxes. The merged box gets a new number. */
export const canMerge = (r: Review) => r.selected.length >= 2;
export const mergeLabel = (count: number) => (count >= 2 ? `Merge ${count} boxes` : "Merge");
export function mergeSelected(r: Review, id: string, img: Size): Review {
  const picked = r.boxes.filter((b) => r.selected.includes(b.id));
  if (picked.length < 2) return r;
  const m = { ...mergeBoxes(id, picked, img), num: r.next };
  return { ...commit(r, [...r.boxes.filter((b) => !r.selected.includes(b.id)), m], [m.id]), next: r.next + 1 };
}

/** Tap on a box or chip: only that box, unless "Select several" is on (or Shift is held). */
export const pick = (r: Review, id: string, several: boolean): Review => toggle(r, id, several);
