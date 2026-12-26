/**
 * The camera's box: it says which thing is the item. Four numbers from 0 to 1 of the upright photo, from its top left.
 * It goes with the photo; the photo itself is never cropped, so the box can be moved or switched off later.
 */
export interface Box { x: number; y: number; w: number; h: number }

/** The frame's share of each side of the picture: about 60% of it, with room on every side. */
export const FILL = 0.78;

const round = (n: number) => Number(n.toFixed(4));

/**
 * The frame as drawn (Guides), in the photo's own numbers. The preview shows the whole picture in the photo's shape,
 * and zoom and turning act on both alike, so its place on the screen is its place in the photo at any zoom, either way up.
 */
export const CAMERA_BOX: Box = { x: round((1 - FILL) / 2), y: round((1 - FILL) / 2), w: FILL, h: FILL };

/**
 * Whether an item on the box's line gets a hint before the photo. Off: the item stays whole, and the hint came on every
 * photo it could judge (Akil, 10 of 10). Needed if the box ever cuts at its line; "box" then leaves QUIET too (checks.ts).
 */
export const BOX_HINT = false;

/** The least the seller can make of it, each side: a fingertip still finds its corners apart. */
export const LEAST = 0.25;
/** How near a finger must come to a corner or a side, in px: half of the usual 44. */
const REACH = 22;

/** What a finger holds: some of the box's sides, or all of it ("move"). */
export interface Grip { left?: boolean; top?: boolean; right?: boolean; bottom?: boolean; move?: boolean }

/**
 * What a finger at x, y (px on the picture) can pull: a corner, the middle third of a side, or the whole box from inside.
 * Only the middle of a side, so a finger that changes the exposure near a line rarely takes the box along.
 */
export function gripAt(x: number, y: number, box: Box, size: { width: number; height: number }): Grip | undefined {
  const l = box.x * size.width, t = box.y * size.height, w = box.w * size.width, h = box.h * size.height;
  const left = Math.abs(x - l) <= REACH, right = Math.abs(x - l - w) <= REACH, top = Math.abs(y - t) <= REACH, bottom = Math.abs(y - t - h) <= REACH;
  if ((left || right) && (top || bottom)) return { left, right: right && !left, top, bottom: bottom && !top };
  const middle = (at: number, from: number, long: number) => at > from + long / 3 && at < from + (long * 2) / 3;
  if ((left || right) && middle(y, t, h)) return left ? { left } : { right };
  if ((top || bottom) && middle(x, l, w)) return top ? { top } : { bottom };
  return x > l && x < l + w && y > t && y < t + h ? { move: true } : undefined;
}

/** The box after a pull of dx, dy (shares of the picture) from `was`: never past the photo, never under LEAST. */
export function pulled(was: Box, grip: Grip, dx: number, dy: number): Box {
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  if (grip.move) return { ...was, x: round(clamp(was.x + dx, 0, 1 - was.w)), y: round(clamp(was.y + dy, 0, 1 - was.h)) };
  const r = was.x + was.w, b = was.y + was.h;
  const x0 = grip.left ? clamp(was.x + dx, 0, r - LEAST) : was.x, x1 = grip.right ? clamp(r + dx, was.x + LEAST, 1) : r;
  const y0 = grip.top ? clamp(was.y + dy, 0, b - LEAST) : was.y, y1 = grip.bottom ? clamp(b + dy, was.y + LEAST, 1) : b;
  return { x: round(x0), y: round(y0), w: round(x1 - x0), h: round(y1 - y0) };
}

/**
 * The phone was turned: the same part of the table, in the picture's new shape (`from` and `to`: width / height). A
 * quarter turn swaps the picture's two lengths, so a share of the width counts for less of the now longer one.
 */
export function turnedBox(box: Box, from: number, to: number): Box {
  const k = Math.sqrt(from / to), w = Math.min(1, box.w * k), h = Math.min(1, box.h / k);
  const start = (middle: number, by: number, side: number) => Math.min(1 - side, Math.max(0, 0.5 + (middle - 0.5) * by - side / 2));
  return { x: round(start(box.x + box.w / 2, k, w)), y: round(start(box.y + box.h / 2, 1 / k, h)), w: round(w), h: round(h) };
}

/** The whole photo counts: the corner marks go out to its edges, so the normal box doesn't seem to still choose. */
export const WHOLE_PHOTO: Box = { x: 0.02, y: 0.02, w: 0.96, h: 0.96 };

export const middleOf = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/**
 * Whether LiDAR measures what's in the box: it reads the middle tenth of the picture, so that must be in the box's
 * middle half. Else the distance may be another thing's, and none is claimed.
 */
export function measuresBox(box: Box | undefined): boolean {
  if (!box) return true;
  const m = middleOf(box), off = (at: number, side: number) => Math.abs(at - 0.5) + 0.05 > side / 4;
  return !off(m.x, box.w) && !off(m.y, box.h);
}

/** What the camera said about a photo, without LiDAR's distance where that may be another thing's: for the record and "too close". */
export const metaOfBox = <M extends { distanceM?: number }>(box: Box | undefined, meta: M): M => (measuresBox(box) ? meta : { ...meta, distanceM: undefined });

/** The box the seller set, for the next photo of the same item; another item starts with the normal one. */
export interface Kept { item: string; box: Box; shape: number }
let kept: Kept | undefined;
export const keepBox = (item: string | undefined, box: Box | undefined, shape: number) => {
  if (item) kept = box && { item, box, shape };
};
export const boxFor = (item: string | undefined) => (item && kept?.item === item ? kept : undefined);

type Side = "left" | "top" | "right" | "bottom";
/** What the server found at the box, for one cutout version. */
export interface BoxResult {
  revision: number;
  /** The sides the item reaches. It stays whole, so this alone is never said. */
  touches: Side[];
  /** The sides where something thin that runs out of the photo was cut off. */
  cut?: Side[];
  /** A separate thing beside the item was left out. */
  left_out?: boolean;
  /** Nothing was found in the box. */
  empty: boolean;
  /** The box couldn't be put on the cutout, which is the whole one then. */
  error?: { code: string } | null;
}

/** With an upload. No box: the whole photo counts, as for every photo that isn't from this camera. */
export function appendBox(form: FormData, box: Box | undefined) {
  if (box) form.append("box", JSON.stringify(box));
}
