import { type Box, type Grip } from "./box";
import { GESTURE, type Point } from "./controls";

/** On the picture, in px from its top left. */
export interface Place { x: number; y: number; width: number; height: number }
interface Size { width: number; height: number }

/** Half of the square at the tapped point. */
export const HALF = 36;
/** What a finger can press of the sun and its number, and of the number that stays. */
const SUN = { width: 68, height: 44 }, CHIP = { width: 76, height: 44 };
const GAP = 2;
/** Kept free around the box's lines: a finger's reach there (box.ts), and the corner marks as drawn (Guides). */
const FREE = 32;

export const inside = (p: Place, x: number, y: number) => x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height;

/** Whether it lies where a finger takes hold of the box: 2 on a corner, 1 on the middle of a side, else 0. */
function covers(p: Place, box: Box | undefined, size: Size): number {
  if (!box) return 0;
  const l = box.x * size.width, t = box.y * size.height, w = box.w * size.width, h = box.h * size.height;
  const hits = (x0: number, x1: number, y0: number, y1: number) => p.x < x1 + FREE && p.x + p.width > x0 - FREE && p.y < y1 + FREE && p.y + p.height > y0 - FREE;
  if ([l, l + w].some((x) => [t, t + h].some((y) => hits(x, x, y, y)))) return 2;
  const side = [t, t + h].some((y) => hits(l + w / 3, l + (w * 2) / 3, y, y)) || [l, l + w].some((x) => hits(x, x, t + h / 3, t + (h * 2) / 3));
  return side ? 1 : 0;
}

/** The first that covers nothing of the box, else the first off its corners. */
const freest = (places: Place[], box: Box | undefined, size: Size): Place | undefined =>
  places.find((p) => covers(p, box, size) === 0) ?? places.find((p) => covers(p, box, size) === 1);

const clamp = (n: number, hi: number) => Math.min(hi, Math.max(0, n));

/** The sun beside the tapped point: right of it, else left, under or over it, else the nearest free place. A drag on it changes the brightness. None on a picture too small for it. */
export function sunAt(point: Point, size: Size, box: Box | undefined): Place | undefined {
  const x = point.x * size.width, y = point.y * size.height, { width, height } = SUN, off = HALF + GAP;
  const down = clamp(y - height / 2, size.height - height), across = clamp(x - width / 2, size.width - width);
  const places = [{ x: x + off, y: down }, { x: x - off - width, y: down }, { x: across, y: y + off }, { x: across, y: y - off - height }]
    .map((p) => ({ ...p, width, height })).filter((p) => p.x >= 0 && p.y >= 0 && p.x + width <= size.width && p.y + height <= size.height);
  const beside = freest(places, box, size);
  if (beside) return beside;
  const near: (Place & { far: number })[] = [];
  for (let px = 0; px <= size.width - width; px += 8) for (let py = 0; py <= size.height - height; py += 8) {
    const dx = Math.abs(px + width / 2 - x), dy = Math.abs(py + height / 2 - y);
    if (dx >= off + width / 2 || dy >= off + height / 2) near.push({ x: px, y: py, width, height, far: Math.hypot(dx, dy) });
  }
  near.sort((a, b) => a.far - b.far);
  const at = freest(near, box, size) ?? near[0];
  return at && { x: at.x, y: at.y, width, height };
}

/** The brightness that stays while it isn't 0: from the top left on, or (`low`) from the bottom right. */
export function chipAt(size: Size, box: Box | undefined, low: boolean): Place {
  const { width, height } = CHIP, room = size.width - width - 2 * GAP, places: Place[] = [];
  for (let along = 0; along <= room; along += 4) places.push({ x: low ? size.width - width - GAP - along : GAP + along, y: low ? size.height - height - GAP : GAP, width, height });
  return freest(places, box, size) ?? places[0];
}

/**
 * What a drag does. With a box, one in it is always the box's, and only one from the sun changes the brightness,
 * so the box can be moved right after a tap too. Without a box, up or down does while the tapped point `shows`.
 * undefined: it isn't a drag yet.
 */
export function dragDoes({ dx, dy, box, grip, sun, shows }: { dx: number; dy: number; box: boolean; grip?: Grip; sun: boolean; shows: boolean }): "box" | "light" | "none" | undefined {
  if (Math.hypot(dx, dy) <= GESTURE.slop) return undefined;
  if (box && !sun) return grip ? "box" : "none";
  return (sun || shows) && Math.abs(dy) > Math.abs(dx) ? "light" : "none";
}
