import type { Level, Tilt, View } from "./level";

/**
 * The glass: the one angle the iPhone app's Take photo asks for, with the level in the same picture. A sheet of glass
 * leans over the camera's picture by as much as the phone is off; held right, it lies flush in the box.
 */

/** How far below the horizon the camera points, in degrees: the user's own photos came out best at about this. */
export const ANGLE = 40;
/** Green from this near on, and until this far off: 36 to 44, then up to 35 and 45. Never past those, so "must" holds. */
const NEAR = { in: 4, out: 5 };
/** The same for the horizon, as in level.ts. */
const ROLL = { in: 2, out: 3 };
/** The glass stays where it is until the phone has really moved this far, in degrees, so a hand's tremor doesn't show. */
export const SLACK = 0.4;
/** Looking down from here on there is no horizon to be level with (level.ts FLAT). */
const FLAT = 70;

/** Whether guided shots with an angle of their own get the glass and its 40° too. Off: they keep their angles and their look. */
const GUIDED_TOO = false;

export const usesGlass = (o: { behind: boolean; multiple: boolean; blind: boolean; free: boolean; view?: View }): boolean =>
  o.behind && !o.blind && (o.multiple || (GUIDED_TOO && !!o.view && !o.free));

export interface GlassLevel extends Level {
  /** The one word that says what to do; none when right. */
  tip?: "Tilt down" | "Tilt up" | "Turn left" | "Turn right";
  /** How the glass is drawn, in degrees: leaning (+ its upper edge comes nearer) and turned (+ clockwise). 0 and 0: flush. */
  lean: number;
  turn: number;
  /** The reading the glass is drawn from, a little behind the real one. */
  drawn: Tilt;
}

const clamp = (n: number, most: number) => Math.min(most, Math.max(-most, n));
/** `was`, unless `now` has got further from it than SLACK: then just that far behind. */
const slack = (was: number | undefined, now: number) => (was === undefined ? now : was + Math.sign(now - was) * Math.max(0, Math.abs(now - was) - SLACK));

/** `was`: the reading before, for what stays a little longer (green, and the glass itself). */
export function glassLevel(tilt: Tilt, was?: GlassLevel): GlassLevel {
  const past = tilt.pitch - ANGLE, flat = tilt.pitch >= FLAT;
  const atAngle = Math.abs(past) <= (was?.atAngle ? NEAR.out : NEAR.in);
  const straight = flat || Math.abs(tilt.roll) <= (was?.straight ? ROLL.out : ROLL.in);
  const tip = !atAngle ? (past < 0 ? "Tilt down" : "Tilt up") : !straight ? (tilt.roll > 0 ? "Turn left" : "Turn right") : undefined;
  const drawn = { pitch: slack(was?.drawn.pitch, tilt.pitch), roll: slack(was?.drawn.roll, tilt.roll) };
  // From the green's edge on, so it settles without a jump; at least 6°, so it never looks flush while it isn't
  const lean = atAngle ? 0 : -Math.sign(past) * Math.min(60, Math.max(6, (Math.abs(drawn.pitch - ANGLE) - NEAR.in) * 3.2));
  const turn = straight ? 0 : clamp(-drawn.roll * 1.25, 45);
  return { tilt, target: ANGLE, straight, atAngle, tip, lean, turn, drawn };
}

export interface Rect { x: number; y: number; w: number; h: number }

/** The glass's corners on the picture, from the upper left clockwise: a sheet the size of the box, hinged on its middle. */
export function glassCorners(box: Rect, lean: number, turn: number): { x: number; y: number }[] {
  const a = (lean * Math.PI) / 180, r = (turn * Math.PI) / 180, w = box.w / 2, h = box.h / 2;
  // Seen from as far as the sheet's longer side twice, so it leans alike in a small box and a large one
  const eye = 4 * Math.max(w, h);
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([u, v]) => {
    const s = eye / (eye + v * Math.sin(a)), x = u * s, y = v * Math.cos(a) * s;
    return { x: box.x + w + x * Math.cos(r) - y * Math.sin(r), y: box.y + h + x * Math.sin(r) + y * Math.cos(r) };
  });
}
