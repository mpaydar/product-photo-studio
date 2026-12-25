import type { Level } from "./level";

/**
 * How the level holds the shutter: one setting for the whole camera (open: the user said on Dec 24 the app "must
 * be optimized to enforce lense angle on a level"; what that means for the shutter is being asked).
 * - "tip": the level and angle are tips; the shutter always works (today's behaviour, the default).
 * - "hold": the shutter waits until the phone is level and at the angle; after HOLD_MS a "Take it anyway" appears.
 * - "off": no level or angle tips, and nothing held.
 */
export type ShutterMode = "tip" | "hold" | "off";

export const SHUTTER_MODE: ShutterMode = "tip";

/** How long the shutter is held before "Take it anyway" shows. */
export const HOLD_MS = 3000;

export interface ShutterGate {
  /** Whether the level and angle give tips (and count for Ready). */
  levelTips: boolean;
  /** Whether the shutter is held now (it isn't level yet). */
  held: boolean;
}

/** The gate for a mode and the level now; no level (a computer, no sensor) never holds anything. */
export function shutterGate(mode: ShutterMode, level: Level | undefined): ShutterGate {
  if (mode === "off") return { levelTips: false, held: false };
  const right = !level || (level.straight && level.atAngle);
  return { levelTips: true, held: mode === "hold" && !right };
}
