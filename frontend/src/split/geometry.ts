/** Box maths for the Split review, all in image pixels. Pure, so it is easy to test. */
export interface Box {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  label?: string;
}
export interface Size {
  width: number;
  height: number;
}
export type Corner = "nw" | "ne" | "sw" | "se";

/** Boxes under this score are shown dashed and the seller is asked. */
export const LOW_SCORE = 0.5;
/** Smallest side of a box, in image pixels (never larger than the image). */
export const MIN_SIDE = 24;

export const isLow = (b: Box) => b.score < LOW_SCORE;
const minSide = (img: Size) => Math.max(1, Math.min(MIN_SIDE, img.width, img.height));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps a box inside the image, at least the minimum size, never negative. */
export function clampBox(b: Box, img: Size): Box {
  const min = minSide(img);
  const width = clamp(Number.isFinite(b.width) ? b.width : min, min, img.width);
  const height = clamp(Number.isFinite(b.height) ? b.height : min, min, img.height);
  const x = clamp(Number.isFinite(b.x) ? b.x : 0, 0, img.width - width);
  const y = clamp(Number.isFinite(b.y) ? b.y : 0, 0, img.height - height);
  return { ...b, x, y, width, height };
}

/** Moves a box by dx, dy, stopping at the image edge. */
export const moveBox = (b: Box, dx: number, dy: number, img: Size): Box => clampBox({ ...b, x: b.x + dx, y: b.y + dy }, img);

/** Drags one corner to a point; the opposite corner stays put. The box can't flip or shrink under the minimum. */
export function resizeBox(b: Box, corner: Corner, px: number, py: number, img: Size): Box {
  const min = minSide(img);
  const left = corner === "nw" || corner === "sw";
  const top = corner === "nw" || corner === "ne";
  const fixedX = left ? b.x + b.width : b.x;
  const fixedY = top ? b.y + b.height : b.y;
  const x = clamp(px, 0, img.width);
  const y = clamp(py, 0, img.height);
  let nx = left ? Math.min(x, fixedX - min) : fixedX;
  let nw = left ? fixedX - nx : Math.max(x, fixedX + min) - fixedX;
  let ny = top ? Math.min(y, fixedY - min) : fixedY;
  let nh = top ? fixedY - ny : Math.max(y, fixedY + min) - fixedY;
  // Pushed past the far edge by the minimum: slide back inside
  if (nx + nw > img.width) nx = img.width - nw;
  if (ny + nh > img.height) ny = img.height - nh;
  nw = Math.max(nw, min);
  nh = Math.max(nh, min);
  return clampBox({ ...b, x: nx, y: ny, width: nw, height: nh }, img);
}

/** A new box from a drag between two points, in any direction. Null if it is too small to be a box. */
export function boxFromDrag(id: string, a: { x: number; y: number }, c: { x: number; y: number }, img: Size): Box | null {
  const x1 = clamp(Math.min(a.x, c.x), 0, img.width);
  const y1 = clamp(Math.min(a.y, c.y), 0, img.height);
  const x2 = clamp(Math.max(a.x, c.x), 0, img.width);
  const y2 = clamp(Math.max(a.y, c.y), 0, img.height);
  if (x2 - x1 < minSide(img) || y2 - y1 < minSide(img)) return null;
  // Drawn by hand, so the seller is sure of it
  return clampBox({ id, x: x1, y: y1, width: x2 - x1, height: y2 - y1, score: 1 }, img);
}

/** The smallest box holding all of these. Keeps the best score and the first label. */
export function mergeBoxes(id: string, boxes: Box[], img: Size): Box {
  const x1 = Math.min(...boxes.map((b) => b.x));
  const y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.width));
  const y2 = Math.max(...boxes.map((b) => b.y + b.height));
  const label = boxes.find((b) => b.label)?.label;
  return clampBox({ id, x: x1, y: y1, width: x2 - x1, height: y2 - y1, score: Math.max(...boxes.map((b) => b.score)), ...(label && { label }) }, img);
}

/** Screen order: top to bottom, then left to right, so the numbers read like a page. */
export const readingOrder = (boxes: Box[]): Box[] =>
  [...boxes].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x);

/** The body of POST /api/images/{id}/split/confirm. */
export const confirmPayload = (boxes: Box[], img: Size) => ({
  boxes: readingOrder(boxes).map((b) => {
    const c = clampBox(b, img);
    return { x: Math.round(c.x), y: Math.round(c.y), width: Math.round(c.width), height: Math.round(c.height) };
  }),
});
