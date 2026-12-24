/**
 * The Straight edge: a line the seller lays along a straight part (a screen or box edge). Brush strokes painted
 * while it's on stop at it, on the side where they started. Points are fractions of the photo before turning, as
 * for strokes, so the same rule draws here and on the server.
 */

/** x1, y1, x2, y2. */
export type Edge = [number, number, number, number];

/** Which side of the infinite line through the edge a point is on: 1, -1, or 0 on the line (in pixel space). */
export function sideOf(edge: Edge, x: number, y: number, { width, height }: { width: number; height: number }): -1 | 0 | 1 {
  const [ax, ay, bx, by] = [edge[0] * width, edge[1] * height, edge[2] * width, edge[3] * height];
  // Exactly as the server: a cross product of 0 is on the line, nothing else is
  const cross = (bx - ax) * (y * height - ay) - (by - ay) * (x * width - ax);
  return cross > 0 ? 1 : cross < 0 ? -1 : 0;
}

/** An edge that can clip: four finite numbers, two different ends. */
export function readEdge(value: unknown): Edge | undefined {
  if (!Array.isArray(value) || value.length !== 4 || !value.every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  // The ends may lie well outside the photo: a ruler laid past the item's end (the server allows −10…11)
  if (!value.every((n) => n >= -10 && n <= 11)) return undefined;
  const e = value.map((n) => Math.round(n * 1e4) / 1e4) as Edge;
  return e[0] === e[2] && e[1] === e[3] ? undefined : e;
}

/**
 * The side of the photo a stroke may paint, as a polygon in the renderer's photo space (pixels, 0, 0 at the
 * photo's center), far larger than the photo. Undefined when there's nothing to clip: no edge, or a first point on it.
 */
export function clipPolygon(edge: Edge | undefined, first: [number, number], size: { width: number; height: number }): [number, number][] | undefined {
  if (!edge) return undefined;
  const side = sideOf(edge, first[0], first[1], size);
  if (side === 0) return undefined;
  const { width, height } = size;
  const ax = (edge[0] - 0.5) * width, ay = (edge[1] - 0.5) * height;
  const bx = (edge[2] - 0.5) * width, by = (edge[3] - 0.5) * height;
  const length = Math.hypot(bx - ax, by - ay);
  const dx = (bx - ax) / length, dy = (by - ay) / length;
  // The normal toward the stroke's side: cross(d, n) has the side's sign
  const nx = -dy * side, ny = dx * side;
  const far = 4 * (width + height);
  return [
    [ax - dx * far, ay - dy * far],
    [bx + dx * far, by + dy * far],
    [bx + dx * far + nx * far, by + dy * far + ny * far],
    [ax - dx * far + nx * far, ay - dy * far + ny * far],
  ];
}

/** Ready for a label along the line (Add size) and a corner-to-corner diagonal (Screen size): in pixels of a picture. */
export function lineOf(edge: Edge, { width, height }: { width: number; height: number }) {
  const [ax, ay, bx, by] = [edge[0] * width, edge[1] * height, edge[2] * width, edge[3] * height];
  return { length: Math.hypot(bx - ax, by - ay), angle: Math.atan2(by - ay, bx - ax), middle: { x: (ax + bx) / 2, y: (ay + by) / 2 } };
}
