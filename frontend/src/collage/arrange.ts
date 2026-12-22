/**
 * Arranging photos in a collage, as UX's spec describes it (ux-multi-photo-2026-12-21.md, sections 4 and 7).
 * Pure functions, so they can be tested without a screen.
 */
import type { Rect } from "../editor/editState";
import layouts from "./layouts.json";

export type Shape = "square" | "upright" | "wide";
export const SHAPES: Record<Shape, { width: number; height: number; name: string }> = {
  square: { width: 1200, height: 1200, name: "Square" },
  upright: { width: 1200, height: 1600, name: "Upright" },
  wide: { width: 1600, height: 1200, name: "Wide" },
};

export interface Template {
  id: string;
  name: string;
  /** x, y, width, height on a 12 x 12 grid. The first is the main photo. */
  f: number[][];
  /** Frames on top of each other on purpose, like a close-up in a corner. */
  inset?: boolean;
}
export const TEMPLATES = layouts.layouts as Template[];
const UNIT = layouts.unit;

/** Space between frames and around them, as fractions of the collage's width. */
export const GAP = 0.012;

/** A template's frames in fractions of the collage. The gap is taken evenly from inner edges, the margin from outer ones. */
export function framesFor(template: Template, out: { width: number; height: number }, gap = GAP): Rect[] {
  const gx = gap;
  const gy = (gap * out.width) / out.height;
  return template.f.map(([x, y, w, h]) => {
    // Outer edges keep a full gap as margin, inner edges half a gap each
    const left = x / UNIT + (x === 0 ? gx : gx / 2);
    const top = y / UNIT + (y === 0 ? gy : gy / 2);
    const right = (x + w) / UNIT - (x + w === UNIT ? gx : gx / 2);
    const bottom = (y + h) / UNIT - (y + h === UNIT ? gy : gy / 2);
    return { x: left, y: top, width: right - left, height: bottom - top };
  });
}

/** How badly photos fit a template: frame area x |ln(photo shape / frame shape)|, added up. Lower is better. */
export function mismatch(template: Template, shapes: number[], out: { width: number; height: number }): number {
  return framesFor(template, out).reduce((sum, frame, i) => {
    const frameShape = (frame.width * out.width) / (frame.height * out.height);
    return sum + frame.width * frame.height * Math.abs(Math.log(shapes[i] / frameShape));
  }, 0);
}

/** The share of the collage the photos cover when each is shown whole in its frame. */
export function filled(template: Template, shapes: number[], out: { width: number; height: number }): number {
  return framesFor(template, out).reduce((sum, frame, i) => {
    const frameShape = (frame.width * out.width) / (frame.height * out.height);
    const ratio = Math.min(shapes[i] / frameShape, frameShape / shapes[i]);
    return sum + frame.width * frame.height * ratio;
  }, 0);
}

export interface Suggestion {
  template: Template;
  score: number;
  filled: number;
}

/**
 * Templates for this many photos, best first. Those leaving more than 60% empty are left out, unless
 * nothing else is left. Within 0.05 of each other, the one with the larger main frame goes first.
 */
export function suggest(shapes: number[], shape: Shape, { inset = false } = {}): Suggestion[] {
  const out = SHAPES[shape];
  const all = TEMPLATES.filter((t) => t.f.length === shapes.length && (inset || !t.inset)).map((template) => ({
    template,
    score: mismatch(template, shapes, out),
    filled: filled(template, shapes, out),
  }));
  const usable = all.filter((s) => s.filled >= 0.4);
  const mainArea = (t: Template) => t.f[0][2] * t.f[0][3];
  return (usable.length ? usable : all).sort((a, b) =>
    Math.abs(a.score - b.score) <= 0.05 ? mainArea(b.template) - mainArea(a.template) : a.score - b.score,
  );
}

/** The collage's shape whose best layout leaves the least empty space. */
export function bestShape(shapes: number[]): Shape {
  let best: { shape: Shape; filled: number } | undefined;
  for (const shape of Object.keys(SHAPES) as Shape[]) {
    const [first] = suggest(shapes, shape);
    if (first && (!best || first.filled > best.filled + 1e-9)) best = { shape, filled: first.filled };
  }
  return best?.shape ?? "square";
}

/**
 * How a photo sits in its frame, as an edit's subject scale (1 = whole photo just fits). A cutout is always
 * whole; a photo with its background fills the frame only when that hides at most 10% of it.
 */
export function fitScale(photoShape: number, frameShape: number, cutout: boolean): number {
  if (cutout) return 1;
  const fill = Math.max(photoShape / frameShape, frameShape / photoShape);
  // Filling hides 1 - 1 / fill of the photo
  return 1 - 1 / fill <= 0.1 ? fill : 1;
}

/**
 * The first arrangement of a Group: wide collages put the main item left at about 60% of the width and
 * the others beside it; square and upright ones put it on top and the others in a row below. Bottoms
 * share a line and nothing overlaps. Shapes are the items' visible width / height.
 */
export function arrangeGroup(shapes: number[], shape: Shape, margin = 0.06): Rect[] {
  const out = SHAPES[shape];
  const aspect = out.width / out.height;
  const [main, ...rest] = shapes;
  const gap = 0.03;
  const my = margin * aspect;
  // Boxes in collage fractions; widths are fractions of the width, heights of the height
  const box = (s: number, w: number) => ({ width: w, height: (w / s) * aspect });
  let boxes: Rect[];
  if (shape === "wide" && rest.length > 0) {
    const m = box(main, 0.6 - margin);
    const width = (1 - 2 * margin - m.width - gap * rest.length) / rest.length;
    const others = rest.map((s) => box(s, width));
    const tallest = Math.max(m.height, ...others.map((o) => o.height));
    const scale = Math.min(1, (1 - 2 * my) / tallest);
    const bottom = 1 - my - (1 - 2 * my - tallest * scale) / 2;
    let x = margin;
    boxes = [m, ...others].map((b) => {
      const r = { x, y: bottom - b.height * scale, width: b.width * scale, height: b.height * scale };
      x += b.width * scale + gap;
      return r;
    });
  } else {
    const rowWidth = (1 - 2 * margin - gap * Math.max(0, rest.length - 1)) / Math.max(1, rest.length);
    // The row stays low, so the main item is the largest
    const rowLimit = 0.3;
    const others = rest.map((s) => {
      const b = box(s, Math.min(rowWidth, 0.45));
      return b.height > rowLimit ? box(s, (rowLimit / aspect) * s) : b;
    });
    const rowHeight = Math.max(0, ...others.map((o) => o.height));
    let m = box(main, 1 - 2 * margin);
    const room = 1 - 2 * my - (rest.length ? rowHeight + gap * aspect : 0);
    if (m.height > room) m = box(main, (room / aspect) * main);
    const total = m.height + (rest.length ? gap * aspect + rowHeight : 0);
    const top = (1 - total) / 2;
    const mainBox = { x: (1 - m.width) / 2, y: top, width: m.width, height: m.height };
    const used = others.reduce((s, o) => s + o.width, 0) + gap * Math.max(0, others.length - 1);
    let x = (1 - used) / 2;
    const rowBottom = top + total;
    boxes = [mainBox, ...others.map((o) => {
      const r = { x, y: rowBottom - o.height, width: o.width, height: o.height };
      x += o.width + gap;
      return r;
    })];
  }
  return boxes;
}
