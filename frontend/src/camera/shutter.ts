import type { Level, View } from "./level";

/**
 * How the level holds the shutter: one setting for the whole camera.
 * - "hold" (the default; the user chose it on Dec 25): the shutter waits until the phone is level and at the angle;
 *   after HOLD_MS a "Take it anyway" appears.
 * - "tip": the level and angle are tips; the shutter always works.
 * - "off": no level or angle tips, and nothing held.
 */
export type ShutterMode = "tip" | "hold" | "off";

export const SHUTTER_MODE: ShutterMode = "hold";

/**
 * The mode for this camera: "hold" turns to "tip" where holding would only get in the way.
 * - shots whose angle the phone can't judge: under (the item turned over), close-ups, items together;
 * - a blind round, which mustn't give itself away;
 * - many photos with no angle asked for, after the first: quick shooting stays quick.
 * No motion data (a computer, motion not allowed, no sensor) never holds either: shutterGate has no level then.
 */
export function shutterModeFor(mode: ShutterMode, o: { free?: boolean; blind?: boolean; multiple?: boolean; view?: View; taken?: number }): ShutterMode {
  if (mode !== "hold") return mode;
  if (o.free || o.blind || (o.multiple && !o.view && (o.taken ?? 0) > 0)) return "tip";
  return mode;
}

/** The short reason by a held shutter. */
export function heldReason(level: Level, view?: View): string {
  if (!level.atAngle) return view === "top" ? "Hold it flat" : view === "three-quarter" ? "Aim at 45°" : "Aim straight on";
  return "Level the phone";
}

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
