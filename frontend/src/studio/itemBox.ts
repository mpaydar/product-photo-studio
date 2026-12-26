import type { EditState, Rect } from "../editor/editState";
import { moveCrop, outputToPhoto, resizeCrop, type Handle } from "../editor/geometry";
import type { AlphaMap } from "./edge";
import { boxToOutput } from "./tap";

/**
 * What counts as the item: only what's inside. Fractions of the upright photo before the seller turns it, as for taps
 * and brush strokes. No box (null) is the whole photo. The photo itself is never cut.
 */
export interface ItemBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Orient = EditState["orient"];

/** Where a box begins on a photo that has none. */
export const START_BOX: ItemBox = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

const WHOLE: Rect = { x: 0, y: 0, width: 1, height: 1 };

/** The box as fractions of the whole photo as it is shown: turned and mirrored, not cropped. */
export const boxOnShown = ({ x, y, w, h }: ItemBox, orient: Orient): Rect =>
  boxToOutput({ x, y, width: w, height: h }, WHOLE, { crop: WHOLE, orient });

/** The inverse of boxOnShown. Kept inside the photo to the last digit, or the server would refuse it. */
export function boxFromShown(rect: Rect, orient: Orient): ItemBox {
  const a = outputToPhoto({ x: rect.x, y: rect.y }, WHOLE, { crop: WHOLE, orient });
  const b = outputToPhoto({ x: rect.x + rect.width, y: rect.y + rect.height }, WHOLE, { crop: WHOLE, orient });
  const side = (p: number, q: number) => {
    const from = Math.max(0, Math.min(p, q));
    let length = Math.min(1, Math.max(p, q)) - from;
    while (from + length > 1) length -= Number.EPSILON;
    return [from, length];
  };
  const [x, w] = side(a.x, b.x);
  const [y, h] = side(a.y, b.y);
  return { x, y, w, h };
}

/** The box after a drag by dx, dy on the photo as shown: by a handle, or whole with none. */
export function dragBox(box: ItemBox, handle: Handle | null, dx: number, dy: number, orient: Orient): ItemBox {
  const shown = boxOnShown(box, orient);
  return boxFromShown(handle ? resizeCrop(shown, handle, dx, dy) : moveCrop(shown, dx, dy), orient);
}

/** A box from the server, or null for the whole photo when it is anything else. */
export function readBox(value: unknown): ItemBox | null {
  if (typeof value !== "object" || value === null) return null;
  const { x, y, w, h } = value as Record<string, unknown>;
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const box = { x, y, w, h } as ItemBox;
  const slack = 1e-6;
  return box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 && box.x + box.w <= 1 + slack && box.y + box.h <= 1 + slack ? box : null;
}

/** How much of a side must be solid before the item counts as cut off there, not a speck. */
const TOUCHING = 0.03;

/**
 * Whether the item reaches the box, so part of it may be outside: something solid right along the inside of a side.
 * A side on the photo's own edge doesn't count, as a bigger box can't help there.
 */
export function itemTouches({ x, y, w, h }: ItemBox, { width, height, alpha }: AlphaMap): boolean {
  const left = Math.round(x * width), right = Math.round((x + w) * width) - 1;
  const top = Math.round(y * height), bottom = Math.round((y + h) * height) - 1;
  const solid = (px: number, py: number) => alpha[py * width + px] > 127;
  // Two pixels deep: the cut may fall between two of the small map's pixels
  const along = (from: number, to: number, at: (i: number, deep: 0 | 1) => boolean) => {
    let count = 0;
    for (let i = from; i <= to; i++) if (at(i, 0) || at(i, 1)) count++;
    return count >= Math.max(2, TOUCHING * (to - from + 1));
  };
  return (left > 0 && along(top, bottom, (i, d) => solid(left + d, i)))
    || (right < width - 1 && along(top, bottom, (i, d) => solid(right - d, i)))
    || (top > 0 && along(left, right, (i, d) => solid(i, top + d)))
    || (bottom < height - 1 && along(left, right, (i, d) => solid(i, bottom - d)));
}
