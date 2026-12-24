import { MAX_COVERS, type Cover } from "../editor/editState";

/**
 * The hidden parts of a photo changed in two places (this browser and the server, or two copies of one photo):
 * everything hidden in either stays hidden. Covers are fractions of the photo before turning, so the two lists
 * combine as they are; across a retake they don't (the pixels changed), and that is the caller's to rule out.
 *
 * Never loses an area:
 * - the same box in both is kept once, in the stronger style (solid over mosaic; the coarser mosaic over a finer one);
 * - a box wholly inside another, at least as strong, adds nothing and is left out;
 * - everything else is kept.
 * Undefined when the parts don't fit in one edit (MAX_COVERS): what to do then is the caller's, never a silent cut.
 *
 * Shared (the editor's saves and collage layers): only for two lists of the same photo (same image id) and the same
 * picture (same original revision; after a retake, don't meet, take the newer). Keep these rules stable.
 */
export function mergeCovers(local: readonly Cover[] | undefined, server: readonly Cover[] | undefined): Cover[] | undefined {
  const all = [...(local ?? []), ...(server ?? [])];
  const kept: Cover[] = [];
  for (const cover of all) {
    const same = kept.findIndex((k) => sameBox(k, cover));
    if (same >= 0) {
      if (strength(cover) > strength(kept[same])) kept[same] = cover;
      continue;
    }
    kept.push(cover);
  }
  // Inside another at least as strong: nothing more is hidden by it
  const merged = kept.filter((c, i) => !kept.some((k, j) => j !== i && inside(c, k) && strength(k) >= strength(c) && !(sameBox(c, k) && j > i)));
  return merged.length > MAX_COVERS ? undefined : merged;
}

/** Solid hides everything; a mosaic hides more the bigger its blocks (its line height). */
export function strength(cover: Cover): number {
  return cover.style === "mosaic" ? Math.min(0.5, cover.line ?? 0) : 1;
}

const EPS = 1e-4;
const sameBox = (a: Cover, b: Cover) =>
  Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS && Math.abs(a.width - b.width) < EPS && Math.abs(a.height - b.height) < EPS;
const inside = (a: Cover, b: Cover) =>
  a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.width <= b.x + b.width + EPS && a.y + a.height <= b.y + b.height + EPS;

/** True when the two lists hide the same parts in the same way (in any order). */
export function sameCovers(a: readonly Cover[] | undefined, b: readonly Cover[] | undefined): boolean {
  const key = (c: Cover) => JSON.stringify([c.x, c.y, c.width, c.height, c.style ?? "solid", c.line ?? null, c.color]);
  const ka = (a ?? []).map(key).sort();
  const kb = (b ?? []).map(key).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}
