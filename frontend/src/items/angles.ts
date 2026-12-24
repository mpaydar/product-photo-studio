import { photoFor, walkFor, type Item, type Shot } from "./shots";

/**
 * Angles while the first cutout runs (UX 2026-12-23 §2): one card above the listing's questions, one tap a shot.
 * Same list and order as the walk. Skipped shots come once more at the end, then the summary.
 */
export type AngleCard =
  | { kind: "next"; shot: Shot; at: number; total: number; known: boolean }
  | { kind: "summary"; done: Shot[]; missing: Shot[]; total: number };

export function angleCard(item: Item, skipped: ReadonlySet<string> = new Set(), only?: readonly string[]): AngleCard {
  const walk = walkFor(item.category);
  // The main photo, not on a shot yet, is the first shot
  const main = item.photo_ids[0];
  if (main && !item.shots[main]?.shot_id && walk[0]) item = { ...item, shots: { ...item.shots, [main]: { shot_id: walk[0].id, shot_index: null } } };
  const open = walk.filter((s) => !photoFor(item, s.id) && (!only || only.includes(s.id)));
  const shot = open.find((s) => !skipped.has(s.id));
  if (shot) return { kind: "next", shot, at: walk.indexOf(shot) + 1, total: walk.length, known: item.category !== null };
  return { kind: "summary", done: walk.filter((s) => photoFor(item, s.id)), missing: walk.filter((s) => !photoFor(item, s.id)), total: walk.length };
}

/** "Next: Lid closed"; with no category, "Next: another angle". */
export const nextTitle = (card: Extract<AngleCard, { kind: "next" }>) => (card.known ? `Next: ${card.shot.title}` : "Next: another angle");

/** The first card says why now; later ones say how. */
export const nextLine = (card: Extract<AngleCard, { kind: "next" }>, first: boolean) =>
  `${first ? "While we work" : card.shot.hint.replace(/\.$/, "")} \u00b7 Shot ${card.at} of ${card.total}`;
