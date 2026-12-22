/**
 * Moving and resizing frames and items by hand, as UX's addendum describes it
 * (ux-collage-move-resize-2026-12-21.md). Pure functions on collage fractions, so they can be tested without a screen.
 */
import type { Rect } from "../editor/editState";
type Point = { x: number; y: number };

export interface Size {
  width: number;
  height: number;
}

/** Smallest frame in a Layout and smallest item in a Group, as a share of the picture's side. */
export const MIN_FRAME = 0.12;
export const MIN_ITEM = 0.08;
/** At least this much of an item stays inside the picture. */
export const KEEP_INSIDE = 0.2;

/** A gap between frames that can be dragged: everything left of (or above) it grows or shrinks against everything right of (or below) it. */
export interface Divider {
  axis: "x" | "y";
  /** The gap's middle, as a fraction of the picture's width (axis x) or height (axis y). */
  at: number;
  /** Where along the gap the handle goes, as a fraction of the other side. */
  from: number;
  to: number;
  /** Frames whose right (or bottom) edge is at the gap. */
  before: string[];
  /** Frames whose left (or top) edge is at the gap. */
  after: string[];
}

interface Framed {
  id: string;
  frame: Rect;
}

const end = (f: Rect, axis: "x" | "y") => (axis === "x" ? f.x + f.width : f.y + f.height);
const start = (f: Rect, axis: "x" | "y") => (axis === "x" ? f.x : f.y);
const across = (axis: "x" | "y") => (axis === "x" ? "y" : "x");
const length = (f: Rect, axis: "x" | "y") => (axis === "x" ? f.width : f.height);

/**
 * The gaps around one frame that touch another frame. Frames closer than `reach` count as neighbours;
 * every frame along the same line takes part, so a row of two above one wide frame moves together.
 */
export function dividersOf(layers: Framed[], id: string, reach = 0.03): Divider[] {
  const self = layers.find((l) => l.id === id);
  if (!self) return [];
  const found: Divider[] = [];
  for (const axis of ["x", "y"] as const) {
    const other = across(axis);
    for (const side of ["before", "after"] as const) {
      // The edge of this frame on that side
      const edge = side === "before" ? start(self.frame, axis) : end(self.frame, axis);
      const facing = layers.filter((l) => l.id !== id && Math.abs((side === "before" ? end(l.frame, axis) : start(l.frame, axis)) - edge) < reach
        && start(l.frame, other) < end(self.frame, other) && end(l.frame, other) > start(self.frame, other));
      if (facing.length === 0) continue;
      const otherEdge = side === "before" ? end(facing[0].frame, axis) : start(facing[0].frame, axis);
      const at = (edge + otherEdge) / 2;
      // Everything whose edge is on this line, on either side
      const before = layers.filter((l) => Math.abs(end(l.frame, axis) - at) < reach).map((l) => l.id);
      const after = layers.filter((l) => Math.abs(start(l.frame, axis) - at) < reach).map((l) => l.id);
      const span = [...before, ...after].map((i) => layers.find((l) => l.id === i)!.frame);
      const from = Math.max(start(self.frame, other), Math.min(...facing.map((l) => start(l.frame, other))));
      const to = Math.min(end(self.frame, other), Math.max(...facing.map((l) => end(l.frame, other))));
      if (span.length && !found.some((d) => d.axis === axis && Math.abs(d.at - at) < 1e-6)) found.push({ axis, at, from, to, before, after });
    }
  }
  return found;
}

/** Halves and thirds, where a divider likes to stop. */
const DIVIDER_STOPS = [1 / 3, 1 / 2, 2 / 3];

/**
 * Moves a divider by `delta` (fractions of the picture along its axis). Frames before it change their far edge,
 * frames after it their near edge; none gets smaller than MIN_FRAME. Snaps at halves and thirds within `snap`.
 */
export function moveDivider<T extends Framed>(layers: T[], divider: Divider, delta: number, snap = 0): { layers: T[]; at: number; snapped?: number } {
  const { axis, before, after } = divider;
  const frames = (ids: string[]) => layers.filter((l) => ids.includes(l.id)).map((l) => l.frame);
  // How far it can go before a frame becomes too small
  const lowest = Math.max(...frames(before).map((f) => MIN_FRAME - length(f, axis)));
  const highest = Math.min(...frames(after).map((f) => length(f, axis) - MIN_FRAME));
  let move = Math.min(Math.max(delta, lowest), highest);
  let snapped: number | undefined;
  for (const stop of DIVIDER_STOPS) {
    if (Math.abs(divider.at + move - stop) <= snap && stop - divider.at >= lowest && stop - divider.at <= highest) {
      move = stop - divider.at;
      snapped = stop;
      break;
    }
  }
  const moved = layers.map((l) => {
    const f = l.frame;
    if (before.includes(l.id)) return { ...l, frame: axis === "x" ? { ...f, width: f.width + move } : { ...f, height: f.height + move } };
    if (after.includes(l.id)) return axis === "x" ? { ...l, frame: { ...f, x: f.x + move, width: f.width - move } } : { ...l, frame: { ...f, y: f.y + move, height: f.height - move } };
    return l;
  });
  return { layers: moved, at: divider.at + move, snapped };
}

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/**
 * Resizes a frame from one corner, the opposite corner staying put. `keepShape` keeps its proportions
 * (Group items, so a photo is never stretched). `aspect` is the picture's width / height.
 */
export function resizeCorner(frame: Rect, corner: Corner, dx: number, dy: number, { keepShape, aspect, min }: { keepShape: boolean; aspect: number; min: number }): Rect {
  const left = corner.endsWith("left");
  const top = corner.startsWith("top");
  // The fixed corner
  const fx = left ? frame.x + frame.width : frame.x;
  const fy = top ? frame.y + frame.height : frame.y;
  let width = frame.width + (left ? -dx : dx);
  let height = frame.height + (top ? -dy : dy);
  const minW = min;
  const minH = min * aspect;
  if (keepShape) {
    // Follow whichever direction moved more, as a share of the size
    const k = Math.max(width / frame.width, height / frame.height);
    const smallest = Math.max(minW / frame.width, minH / frame.height);
    const largest = Math.min(1 / frame.width, 1 / frame.height);
    const scale = Math.min(Math.max(k, smallest), largest);
    width = frame.width * scale;
    height = frame.height * scale;
  } else {
    width = Math.max(width, minW);
    height = Math.max(height, minH);
    // A frame stays inside the picture
    width = Math.min(width, left ? fx : 1 - fx);
    height = Math.min(height, top ? fy : 1 - fy);
  }
  return { x: left ? fx - width : fx, y: top ? fy - height : fy, width, height };
}

/** Keeps at least KEEP_INSIDE of an item inside the picture, in each direction. */
export function keepInside(frame: Rect, rotate = 0, aspect = 1): Rect {
  // Measured on what is drawn: a turned item's footprint
  const box = footprint(frame, rotate, aspect);
  const kx = box.width * KEEP_INSIDE;
  const ky = box.height * KEEP_INSIDE;
  const dx = Math.min(Math.max(box.x, kx - box.width), 1 - kx) - box.x;
  const dy = Math.min(Math.max(box.y, ky - box.height), 1 - ky) - box.y;
  return { ...frame, x: frame.x + dx, y: frame.y + dy };
}

/** The box a frame turned by `rotate` degrees around its centre covers, in fractions; aspect is width / height. */
export function footprint(frame: Rect, rotate = 0, aspect = 1): Rect {
  if (!rotate) return frame;
  const a = (rotate * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a));
  const sin = Math.abs(Math.sin(a));
  // In pixels of an output aspect:1, then back to fractions
  const w = frame.width * aspect;
  const h = frame.height;
  const bw = (w * cos + h * sin) / aspect;
  const bh = w * sin + h * cos;
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  return { x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh };
}

/** A point of the picture, in fractions, as it lies in a turned frame's own unturned box. */
export function unturn(p: Point, frame: Rect, rotate = 0, aspect = 1): Point {
  if (!rotate) return p;
  const a = (-rotate * Math.PI) / 180;
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const x = (p.x - cx) * aspect;
  const y = p.y - cy;
  return { x: cx + (x * Math.cos(a) - y * Math.sin(a)) / aspect, y: cy + x * Math.sin(a) + y * Math.cos(a) };
}

/** The turn for a handle dragged to `p` around the frame's centre: straight up is 0. Snaps to the straight angles. */
export function turnAt(p: Point, frame: Rect, aspect: number, { fine = false, snap = 4 } = {}): number {
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  let deg = (Math.atan2((p.x - cx) * aspect, -(p.y - cy)) * 180) / Math.PI;
  if (fine) deg = Math.round(deg / 15) * 15;
  else {
    const straight = Math.round(deg / 90) * 90;
    if (Math.abs(deg - straight) <= snap) deg = straight;
    else deg = Math.round(deg);
  }
  return deg <= -180 ? deg + 360 : deg > 180 ? deg - 360 : deg;
}

/** A line to show while dragging, in picture fractions. */
export interface Guide {
  axis: "x" | "y";
  at: number;
}

/**
 * Moves a frame by (dx, dy) and snaps its edges and middle to the picture's middle and margins and to other
 * frames' edges and middles, within `reach` (fractions of width and height). Returns the guides that caught.
 */
export function moveWithSnap(frame: Rect, dx: number, dy: number, others: Rect[], reach: Size, margin = 0): { frame: Rect; guides: Guide[] } {
  const moved = { ...frame, x: frame.x + dx, y: frame.y + dy };
  const guides: Guide[] = [];
  const snapAxis = (axis: "x" | "y") => {
    const size = length(moved, axis);
    const targets = [0.5, margin, 1 - margin, ...others.flatMap((o) => [start(o, axis), start(o, axis) + length(o, axis) / 2, end(o, axis)])];
    const points = [0, size / 2, size];
    let best: { shift: number; at: number } | undefined;
    for (const t of targets) for (const p of points) {
      const shift = t - (start(moved, axis) + p);
      if (Math.abs(shift) <= (axis === "x" ? reach.width : reach.height) && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, at: t };
    }
    if (best) {
      if (axis === "x") moved.x += best.shift;
      else moved.y += best.shift;
      guides.push({ axis, at: best.at });
    }
  };
  snapAxis("x");
  snapAxis("y");
  return { frame: keepInside(moved), guides };
}

/** The frame a point is over, other than `except`. */
export const frameAt = (layers: Framed[], p: { x: number; y: number }, except?: string) =>
  [...layers].reverse().find((l) => l.id !== except && p.x >= l.frame.x && p.x <= l.frame.x + l.frame.width && p.y >= l.frame.y && p.y <= l.frame.y + l.frame.height);
