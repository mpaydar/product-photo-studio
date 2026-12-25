/**
 * The level and angle, from the browser's device orientation (beta, gamma in degrees). The rear camera looks out
 * of the phone's back (-z). Gravity in the phone's own frame, from W3C DeviceOrientation's Z-X'-Y'' angles:
 * down = (sin γ·cos β, −sin β, −cos γ·cos β). Not from devicemotion: iPhones and Androids give that one opposite signs.
 * - pitch: how far the camera points below the horizon, 0 = straight ahead (a front shot), 90 = straight down.
 * - roll: how far the picture's horizon leans, 0 = level; + = turned clockwise. Read in the screen's own turn:
 *   with the screen turned a° (screen.orientation.angle, counter-clockwise from upright) the phone's +x is up and its
 *   −y is right, so the picture's lean is the phone's own plus a (Meysam: it was minus, 180° off sideways).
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

/** How long smoothing takes to go most of the way, in ms: a hand's tremor (about 10 a second) shrinks to a sixth, a real move is there in 0.3 s. */
const SETTLE_MS = 100;

/**
 * Gravity as shown, `ms` later, on its way to the newest reading. By time and not by reading, so a phone that sends
 * few readings is as calm and as quick as one that sends many; on gravity itself, so nothing jumps at ±180°.
 */
export function toward(was: Down, now: Down, ms: number): Down {
  const a = 1 - Math.exp(-ms / SETTLE_MS);
  const mix = { x: was.x + a * (now.x - was.x), y: was.y + a * (now.y - was.y), z: was.z + a * (now.z - was.z) };
  const len = Math.hypot(mix.x, mix.y, mix.z);
  // There, to a twentieth of a degree: the reading itself, and no more steps
  if (len < 1e-6 || Math.hypot(now.x - mix.x, now.y - mix.y, now.z - mix.z) < 0.05 * DEG) return now;
  return { x: mix.x / len, y: mix.y / len, z: mix.z / len };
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

/** Looking down from 70° on, and until 65°: around 67.5°, halfway between the 45° shots and the straight-down ones, with room for a hand's wobble. */
const FLAT = { in: 70, out: 65 };

/**
 * Close enough to count as there; once green it stays green a little further out, so it doesn't flicker: 2° (out at
 * 3°) for the horizon; 3° (out at 4°) for straight on and straight down, as a hand's tremor makes 2° a chase; 5° (out
 * at 7°) for 45°.
 */
const ROLL = { in: 2, out: 3 };
const PITCH_IN: Record<View, number> = { front: 3, "three-quarter": 5, top: 3 };
const PITCH_OUT: Record<View, number> = { front: 4, "three-quarter": 7, top: 4 };

export interface Level {
  /** As read; the roll is 0 when looking down, where there is no horizon. */
  tilt: Tilt;
  /** The camera looks down: where the bubble sits, instead of a horizon. */
  bubble?: { x: number; y: number };
  /** The angle aimed for, in degrees below the horizon; none without a view. "free" may have one. */
  target?: number;
  /** The horizon is straight (always, when looking down). */
  straight: boolean;
  /** At the view's angle; true when there is no view. */
  atAngle: boolean;
  /** One short tip, or none when both are right. */
  tip?: string;
}

/** Held within this of straight ahead, a photo without a shot is meant straight on; once it is, until a little further. */
const AHEAD = { in: 20, out: 25 };

/**
 * `asked`: the shot's view, or none (a close-up, a lit screen). "free" is a photo without a shot, from the start page:
 * its view follows how the phone is held, straight down or straight on, and in between there is none.
 * `was`: the last reading, for the band between in and out.
 */
export function levelOf(read: Tilt, asked?: View | "free", was?: Level): Level {
  const flat = read.pitch >= (was?.bubble ? FLAT.out : FLAT.in);
  const ahead = read.pitch <= (was?.target === PITCH.front ? AHEAD.out : AHEAD.in);
  const view = asked !== "free" ? asked : flat ? "top" : ahead ? "front" : undefined;
  const tilt = flat ? { pitch: read.pitch, roll: 0 } : read;
  const straight = Math.abs(tilt.roll) <= (was?.straight && !was.bubble ? ROLL.out : ROLL.in);
  // Straight on: ahead at an item that stands, or straight down at one that lies flat. The phone can't know which,
  // so it goes by how it's held
  const target = view === "front" && flat ? PITCH.top : view && PITCH[view];
  const past = target === undefined ? 0 : tilt.pitch - target;
  const same = was?.atAngle && was.target === target;
  const atAngle = !view || Math.abs(past) <= (same ? PITCH_OUT[view] : PITCH_IN[view]);
  let tip: string | undefined;
  if (!atAngle) tip = target === PITCH.top ? "Hold the phone flat, camera straight down" : past > 0 ? "Aim a little higher" : "Aim a little lower";
  else if (!straight) tip = tilt.roll > 0 ? "Turn the phone left to level it" : "Turn the phone right to level it";
  return { tilt, bubble: flat ? bubbleOf(read) : undefined, target, straight, atAngle, tip };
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
