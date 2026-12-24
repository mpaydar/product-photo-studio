import { outputToPhoto } from "../editor/geometry";
import type { EditState } from "../editor/editState";

const ALL = { x: 0, y: 0, width: 1, height: 1 };
/** Rounding of a crop that was turned and back is no difference. */
const EPS = 1e-4;

/** The part of the photo itself a look shows, however it's turned or mirrored. */
function shownPart({ crop, orient }: EditState) {
  const [a, b] = [{ x: crop.x, y: crop.y }, { x: crop.x + crop.width, y: crop.y + crop.height }].map((p) => outputToPhoto(p, ALL, { crop: ALL, orient }));
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

/** `look` shows a part of the photo that is cropped away on `other`. */
export function showsMore(look: EditState, other: EditState): boolean {
  const a = shownPart(look), b = shownPart(other);
  return a.x < b.x - EPS || a.y < b.y - EPS || a.right > b.right + EPS || a.bottom > b.bottom + EPS;
}
