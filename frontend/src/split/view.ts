import type { Size } from "./geometry";

/** The visible part of the photo, in image px. Pinch zooms and pans this, never a box. */
export interface View {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const MAX_ZOOM = 6;
export const fullView = (s: Size): View => ({ x: 0, y: 0, width: s.width, height: s.height });

export type Pt = { x: number; y: number };

/** With 2 or more pointers down, the gesture belongs to the view wherever it started. */
export const gestureOwner = (pointers: number): "box" | "view" => (pointers >= 2 ? "view" : "box");

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Zooms and pans so that the image point under the old finger midpoint follows the new one. Points are fractions (0..1) of the shown svg. */
export function pinchView(v: View, s: Size, a0: [Pt, Pt], a1: [Pt, Pt]): View {
  const d0 = Math.hypot(a0[0].x - a0[1].x, a0[0].y - a0[1].y);
  const d1 = Math.hypot(a1[0].x - a1[1].x, a1[0].y - a1[1].y);
  const ratio = d0 > 1e-6 && d1 > 1e-6 ? d1 / d0 : 1;
  const width = clamp(v.width / ratio, s.width / MAX_ZOOM, s.width);
  const height = (width * s.height) / s.width;
  const m0 = { x: (a0[0].x + a0[1].x) / 2, y: (a0[0].y + a0[1].y) / 2 };
  const m1 = { x: (a1[0].x + a1[1].x) / 2, y: (a1[0].y + a1[1].y) / 2 };
  const ix = v.x + m0.x * v.width;
  const iy = v.y + m0.y * v.height;
  return { x: clamp(ix - m1.x * width, 0, s.width - width), y: clamp(iy - m1.y * height, 0, s.height - height), width, height };
}
