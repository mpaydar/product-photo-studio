import { snap, type CameraControls, type Range } from "./capabilities";

/**
 * The seller's hand on the picture, as camera settings (camera pro controls, 6b): a tap focuses and exposes at a
 * point, a long press locks focus and exposure, and a vertical drag after a tap moves the exposure. Pure, so the
 * gestures can be tested without a camera; the screen applies what these return.
 */

/** A point on the picture, 0..1 from its top left (the spec's pointsOfInterest). */
export interface Point {
  x: number;
  y: number;
}

/** How long a press must last to lock, and how far a finger may move and still be a tap or a press (px). */
export const GESTURE = { pressMs: 600, slop: 10, showMs: 3000 };

export function pointOf(clientX: number, clientY: number, box: { left: number; top: number; width: number; height: number }): Point {
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return { x: clamp((clientX - box.left) / box.width), y: clamp((clientY - box.top) / box.height) };
}

/** What a tap at `p` asks of the camera: focus and expose there; undefined when the camera can't be pointed. */
export function tapConstraints(c: CameraControls, p: Point): Record<string, unknown> | undefined {
  if (!c.pointsOfInterest || (!c.focus.tap && !c.exposure.tap)) return undefined;
  const out: Record<string, unknown> = { pointsOfInterest: [{ x: round(p.x), y: round(p.y) }] };
  // Single-shot focuses once there and holds, as a phone's own camera does; continuous keeps at it
  if (c.focus.tap) out.focusMode = c.focus.modes.includes("single-shot") ? "single-shot" : "continuous";
  if (c.exposure.tap) out.exposureMode = c.exposure.modes.includes("single-shot") ? "single-shot" : "continuous";
  return out;
}

/** A lock holds focus and exposure where they are now: manual modes at the camera's current values. */
export function lockConstraints(c: CameraControls, now: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (c.focus.lock) {
    out.focusMode = "manual";
    if (typeof now.focusDistance === "number" && c.focus.distance) out.focusDistance = now.focusDistance;
  }
  if (c.exposure.lock) {
    out.exposureMode = "manual";
    if (typeof now.exposureTime === "number" && c.exposure.time) out.exposureTime = now.exposureTime;
    if (typeof now.iso === "number" && c.exposure.iso) out.iso = now.iso;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Unlocked: back to the camera finding focus and exposure itself. */
export function unlockConstraints(c: CameraControls): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (c.focus.lock) out.focusMode = "continuous";
  if (c.exposure.lock) out.exposureMode = "continuous";
  return Object.keys(out).length ? out : undefined;
}

/** Whether a lock can be offered at all. */
export const canLock = (c: CameraControls) => c.focus.lock || c.exposure.lock;

/**
 * The exposure after a drag: up is brighter; the picture's full height spans the whole range, as on a phone's own
 * camera, snapped to the camera's step.
 */
export function evAfterDrag(start: number, dy: number, height: number, r: Range): number {
  if (!(height > 0)) return snap(start, r);
  return snap(start - (dy / height) * (r.max - r.min), r);
}

/** The press so far: a tap, a long press (lock), a drag (exposure), or nothing yet. */
export type Gesture = "tap" | "press" | "drag" | "none";

/**
 * What a finger did, from where it went down to where it is, and for how long. A drag counts only when a tap has
 * set a point first (`pointSet`): a swipe on its own never moves the exposure.
 */
export function gestureOf(dx: number, dy: number, ms: number, up: boolean, pointSet: boolean): Gesture {
  const moved = Math.hypot(dx, dy) > GESTURE.slop;
  if (moved) return pointSet && Math.abs(dy) > Math.abs(dx) ? "drag" : "none";
  if (ms >= GESTURE.pressMs) return "press";
  return up ? "tap" : "none";
}

/** The fingers of a pinch land within this of each other. */
export const PINCH_MS = 500;

/**
 * What a finger that lands does. "new": a press of its own. "end": the first finger is still held, so neither counts
 * from here, and what it did so far stays. "undo": the same, but so soon that it's a pinch, which must change nothing.
 * `primary` (the first finger on the screen) is always new, so a lost release can't block the next press.
 */
export function landing(held: { id: number; t: number } | undefined, finger: { id: number; primary: boolean; t: number }): "new" | "end" | "undo" {
  if (!held || finger.primary || held.id === finger.id) return "new";
  return finger.t - held.t < PINCH_MS ? "undo" : "end";
}

const round = (n: number) => Math.round(n * 1000) / 1000;
