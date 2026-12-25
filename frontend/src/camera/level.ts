/**
 * The level and angle, from the browser's device orientation (beta, gamma in degrees). The rear camera looks out
 * of the phone's back (-z). Gravity in the phone's own frame, from W3C DeviceOrientation's Z-X'-Y'' angles:
 * down = (sin γ·cos β, −sin β, −cos γ·cos β). Not from devicemotion: iPhones and Androids give that one opposite signs.
 * - pitch: how far the camera points below the horizon, 0 = straight ahead (a front shot), 90 = straight down.
 * - roll: how far the picture's horizon leans, 0 = level; + = turned clockwise. Read in the screen's own turn.
 */
export interface Tilt {
  pitch: number;
  roll: number;
}

const DEG = Math.PI / 180;

/** Gravity in the phone's own frame: x to its right side, y to its top, z out of its screen. Length 1. */
export interface Down {
  x: number;
  y: number;
  z: number;
}

export function downOf(beta: number, gamma: number): Down {
  const b = beta * DEG;
  const g = gamma * DEG;
  return { x: Math.sin(g) * Math.cos(b), y: -Math.sin(b), z: -Math.cos(g) * Math.cos(b) };
}

/**
 * `screenAngle`: the screen's turn (screen.orientation.angle), 90 when the phone is turned a quarter to the left, so
 * it's added back. Near flat the roll is only the direction the phone leans in; levelOf doesn't judge it there.
 */
export function tiltFrom(down: Down, screenAngle = 0): Tilt {
  const across = Math.hypot(down.x, down.y);
  const pitch = Math.atan2(-down.z, across) / DEG;
  const roll = across < 1e-6 ? 0 : Math.atan2(down.x, -down.y) / DEG + screenAngle;
  return { pitch: round(pitch), roll: round(turn(roll)) };
}

export const tiltOf = (beta: number, gamma: number, screenAngle = 0): Tilt => tiltFrom(downOf(beta, gamma), screenAngle);

/** Into -180 to 180. */
const turn = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** How far from the nearest quarter turn: a phone held sideways with its rotation locked is level too. */
export const offLevel = (roll: number): number => {
  const off = roll - Math.round(roll / 90) * 90;
  return round(off);
};

/**
 * One step of smoothing, on gravity itself, so nothing jumps at ±180° or near flat. A small change is mostly the
 * hand's shake and is damped; a large one is a real move and is followed at once.
 */
export function smooth(was: Down | undefined, now: Down): Down {
  if (!was) return now;
  const moved = Math.hypot(now.x - was.x, now.y - was.y, now.z - was.z) / DEG; // about degrees
  const a = Math.min(0.8, 0.12 + moved * 0.08);
  const mix = { x: was.x + a * (now.x - was.x), y: was.y + a * (now.y - was.y), z: was.z + a * (now.z - was.z) };
  const len = Math.hypot(mix.x, mix.y, mix.z);
  return len < 1e-6 ? now : { x: mix.x / len, y: mix.y / len, z: mix.z / len };
}

/** Where the bubble sits when looking down, in degrees across the screen (x right, y down): toward the raised side. */
export function bubbleOf(tilt: Tilt, most = 15): { x: number; y: number } {
  const lean = Math.min(most, 90 - tilt.pitch);
  const r = tilt.roll * DEG;
  return { x: round(-Math.sin(r) * lean), y: round(-Math.cos(r) * lean) };
}

const round = (n: number) => Math.round(n * 10) / 10 || 0;

/** The view a shot asks for: its pitch, or none (a close-up goes where the wear is). */
export type View = "front" | "three-quarter" | "top";
export const PITCH: Record<View, number> = { front: 0, "three-quarter": 45, top: 90 };
export const VIEW_NAME: Record<View, string> = { front: "Straight on", "three-quarter": "45° from above", top: "From straight above" };

/** Looking down counts as flat from |g.z| 0.85 (58°), and until 0.78 (51°), so it doesn't switch back and forth. */
const FLAT = { in: 0.85, out: 0.78 };

/**
 * Close enough to count as there; once green it stays green a little further out, so it doesn't flicker: 2° (out at
 * 3°) for the horizon, straight on and straight down; 5° (out at 7°) for 45°.
 */
const ROLL = { in: 2, out: 3 };
const PITCH_IN: Record<View, number> = { front: 2, "three-quarter": 5, top: 2 };
const PITCH_OUT: Record<View, number> = { front: 3, "three-quarter": 7, top: 3 };

export interface Level {
  tilt: Tilt;
  /** The camera looks down: a bubble instead of a horizon. */
  flat: boolean;
  /** How far the horizon leans from level, in degrees; 0 when flat, where there is none. */
  off: number;
  /** The angle aimed for, in degrees below the horizon; none without a view. */
  target?: number;
  /** The horizon is straight (always, when flat). */
  straight: boolean;
  /** At the view's angle; true when there is no view. */
  atAngle: boolean;
  /** One short tip, or none when both are right. */
  tip?: string;
}

/** `was`: the last reading, for the band between in and out. */
export function levelOf(tilt: Tilt, view?: View, was?: Level): Level {
  const flat = Math.sin(tilt.pitch * DEG) >= (was?.flat ? FLAT.out : FLAT.in);
  const off = flat ? 0 : offLevel(tilt.roll);
  const straight = Math.abs(off) <= (was?.straight && !was.flat ? ROLL.out : ROLL.in);
  // Straight on: ahead at an item that stands, or straight down at one that lies flat. The phone can't know which,
  // so it goes by how it's held
  const target = view === "front" && flat ? PITCH.top : view && PITCH[view];
  const past = target === undefined ? 0 : tilt.pitch - target;
  const same = was?.atAngle && was.target === target;
  const atAngle = !view || Math.abs(past) <= (same ? PITCH_OUT[view] : PITCH_IN[view]);
  let tip: string | undefined;
  if (!atAngle) tip = target === PITCH.top ? "Hold the phone flat, camera straight down" : past > 0 ? "Aim a little higher" : "Aim a little lower";
  else if (!straight) tip = off > 0 ? "Turn the phone left to level it" : "Turn the phone right to level it";
  return { tilt, flat, off, target, straight, atAngle, tip };
}

/**
 * How far the screen is turned from upright, in degrees: screen.orientation where there is one, else the older
 * window.orientation (iPhones before iOS 16.4, where 90 or -90 is sideways); 0 when neither says.
 */
export function screenAngle(scr: { orientation?: { angle?: number } } | undefined = globalThis.screen, win: { orientation?: unknown } | undefined = globalThis.window): number {
  const a = scr?.orientation?.angle;
  if (typeof a === "number" && Number.isFinite(a)) return a;
  const old = win?.orientation;
  return typeof old === "number" && Number.isFinite(old) ? old : 0;
}
