/**
 * The level and angle, from the browser's device orientation (beta, gamma in degrees). The rear camera looks out
 * of the phone's back (-z). Gravity in the phone's own frame, from W3C DeviceOrientation's Z-X'-Y'' angles:
 * down = (sin γ·cos β, −sin β, −cos γ·cos β).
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

export function tiltOf(beta: number, gamma: number, screenAngle = 0): Tilt {
  const b = beta * DEG;
  const g = gamma * DEG;
  const down = { x: Math.sin(g) * Math.cos(b), y: -Math.sin(b), z: -Math.cos(g) * Math.cos(b) };
  const pitch = Math.asin(Math.max(-1, Math.min(1, -down.z))) / DEG;
  // The horizon in the picture: gravity across the screen. Pointing straight down there is none: roll 0
  const across = Math.hypot(down.x, down.y);
  let roll = across < 0.15 ? 0 : Math.atan2(down.x, -down.y) / DEG + screenAngle;
  roll = ((roll + 540) % 360) - 180;
  return { pitch: round(pitch), roll: round(roll) };
}

const round = (n: number) => Math.round(n * 10) / 10 || 0;

/** The view a shot asks for: its pitch, or none (a close-up goes where the wear is). */
export type View = "front" | "three-quarter" | "top";
export const PITCH: Record<View, number> = { front: 0, "three-quarter": 45, top: 90 };
export const VIEW_NAME: Record<View, string> = { front: "Straight on", "three-quarter": "45° from above", top: "From straight above" };

/**
 * Close enough to count as there, for a hand-held phone; once green it stays green a little further out, so it
 * doesn't flicker: the horizon in at 2°, out at 3°; the angle in at 5°, out at 7° (3° and 4° straight down).
 */
const ROLL = { in: 2, out: 3 };
const PITCH_IN: Record<View, number> = { front: 5, "three-quarter": 5, top: 3 };
const PITCH_OUT: Record<View, number> = { front: 7, "three-quarter": 7, top: 4 };

export interface Level {
  tilt: Tilt;
  /** The horizon is straight (no meaning from straight above, where it's always true). */
  straight: boolean;
  /** At the view's angle; true when there is no view. */
  atAngle: boolean;
  /** One short tip, or none when both are right. */
  tip?: string;
}

/** `was`: the last reading, for the band between in and out. */
export function levelOf(tilt: Tilt, view?: View, was?: Level): Level {
  const top = view === "top";
  const straight = top || Math.abs(tilt.roll) <= (was?.straight ? ROLL.out : ROLL.in);
  const off = view ? tilt.pitch - PITCH[view] : 0;
  const atAngle = !view || Math.abs(off) <= (was?.atAngle ? PITCH_OUT[view] : PITCH_IN[view]);
  let tip: string | undefined;
  if (!atAngle) tip = top ? "Hold the phone flat, camera straight down" : off > 0 ? "Aim a little higher" : "Aim a little lower";
  else if (!straight) tip = tilt.roll > 0 ? "Turn the phone left to level it" : "Turn the phone right to level it";
  return { tilt, straight, atAngle, tip };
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
