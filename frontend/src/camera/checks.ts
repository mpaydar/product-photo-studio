/**
 * The shot checks' shared shape (the live checks themselves come in a later slice, from Habibi's piece): each looks
 * at a small frame and says ok, or gives one tip. The screen shows one tip at a time, the most important first.
 */
export const CHECK_IDS = ["blur", "dark", "bright", "glare", "low-contrast", "small", "cut-off", "box"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export interface CheckAnswer {
  id: CheckId | "level" | "angle" | "shake" | "motion" | "near";
  ok: boolean;
  /** Short, what to do: "Hold still", "Add light". Only when not ok. */
  tip?: string;
  /** Blur only: the frame is clearly sharp, well clear of the blur limits (so a gyroscope's shake can't matter). */
  crisp?: boolean;
}

/** A frame's pixels (RGBA), as ImageData has them; a plain object in tests. */
export type Frame = Pick<ImageData, "data" | "width" | "height">;

/** A live check: run at most 10 times a second on a frame 320 px on its long side (shotChecks.CHECK_PX). */
export interface ShotCheck {
  id: CheckId;
  run: (frame: Frame) => CheckAnswer;
}

/**
 * The order tips are shown in: what hurts the cutout first. Blur is the one fault Accuracy has seen eat the item's
 * edges; light barely changes the cutout, so its tips come last and stay gentle. Too close comes before all: it causes
 * the blur, and moving back would read as shaking.
 */
const ORDER: CheckAnswer["id"][] = ["near", "shake", "blur", "cut-off", "box", "angle", "level", "dark", "bright", "low-contrast", "glare", "small", "motion"];

/** The gyroscope's tip: the phone is moving too fast for a sharp photo. */
export const SHAKE_TIP = "Hold still";

/** Closer than the lens can focus. Zooming in wouldn't help: 2x is cut from the same lens. */
export const NEAR_TIP = "Move back a little: too close to be sharp";
/** Once too close, it's off again only this far past the limit, so the tip doesn't flicker there. */
const NEAR_SPARE_M = 0.01;

/**
 * Whether the item is far enough for the lens, only where the phone gave both: the distance it measured (never one
 * picked by hand) and the running camera's closest focus, never the main lens's from the lens list: with LiDAR on they
 * can differ. Else no answer at all, so nothing is claimed.
 */
export function nearCheck(measuredM: number | undefined, minFocusM: number | undefined, wasNear = false): CheckAnswer | undefined {
  if (!measuredM || !minFocusM) return undefined;
  return measuredM < minFocusM + (wasNear ? NEAR_SPARE_M : 0) ? { id: "near", ok: false, tip: NEAR_TIP } : { id: "near", ok: true };
}

/** Very close up LiDAR may lose its reading: "too close" then stays this long, so it doesn't turn into Ready. */
export const NEAR_HOLD_MS = 1500;
export interface NearState { near: boolean; at: number }
/** The state after one more look at the distance, `t` in ms. A new reading decides at once; LiDAR or the camera off clears it. */
export function nearAfter(was: NearState | undefined, d: { on: boolean; metres?: number; minFocusM?: number } | undefined, t: number): NearState | undefined {
  if (!d?.on) return undefined;
  if (d.metres === undefined) return was?.near && t - was.at < NEAR_HOLD_MS ? was : undefined;
  const answer = nearCheck(d.metres, d.minFocusM, was?.near);
  return answer && { near: !answer.ok, at: t };
}

/** An iPhone where motion wasn't allowed: no level or shake check, said once, quietly (iOS asks again only after Safari reopens). */
export const MOTION_TIP = "No level: motion access wasn't allowed";

/** The glass without a reading: how to hold the phone by eye. */
export const NO_ANGLE_TIP = "The angle isn't measured. Aim a bit less than halfway down";

/** The shutter's photo couldn't be saved (the phone ran short of memory): loud, so the seller knows to take it again. */
export const SAVE_TIP = "Couldn't save that photo. Try again";

export const TIPS: Record<CheckId, string> = {
  blur: "Hold still: the photo is blurry",
  dark: "More light will look better",
  bright: "Softer light will look better",
  glare: "Glare on the item: tilt it a little",
  "low-contrast": "Try a plainer background",
  small: "Move closer, but leave room inside the box",
  "cut-off": "Step back: part of the item is cut off",
  box: "Move back a little: leave room inside the box",
};

/**
 * Quiet hints: about how the listing looks, never holding back Ready (Accuracy: small, light and contrast barely
 * change the cutout), or an item on the box's line, which stays whole anyway. Blur and a cut-off item are loud; the level and angle stay as built (no tilt data yet).
 */
export const QUIET: ReadonlySet<CheckAnswer["id"]> = new Set(["small", "box", "low-contrast", "glare", "dark", "bright", "motion"]);

/** The one tip to show, whether it's loud, and whether everything that matters is right (Ready). */
export function pickTip(answers: CheckAnswer[]): { tip?: string; loud: boolean; ready: boolean } {
  const bad = answers.filter((a) => !a.ok).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return { tip: bad[0]?.tip, loud: !!bad[0] && !QUIET.has(bad[0].id), ready: answers.length > 0 && bad.every((a) => QUIET.has(a.id)) };
}

/** The worst thing wrong now, by ORDER: a loud one first, else a quiet one; undefined when nothing is. */
export function worstOf(answers: CheckAnswer[]): CheckAnswer["id"] | undefined {
  return offInOrder(answers)[0];
}

/** The checks that are off, worst first: loud ones by ORDER, then quiet ones. */
export function offInOrder(answers: CheckAnswer[]): CheckAnswer["id"][] {
  const bad = answers.filter((a) => !a.ok).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return [...bad.filter((a) => !QUIET.has(a.id)), ...bad.filter((a) => QUIET.has(a.id))].map((a) => a.id);
}

/**
 * A blind round (?camblind=N, the user's real-phone test): nothing is shown, but what would have been is put in
 * the photo's name, camera-<time>-r<N>-<ready | the worst check>.jpg, to judge against afterwards.
 */
export function blindLabel(answers: CheckAnswer[], ready: boolean): string {
  return ready ? "ready" : worstOf(answers) ?? "waiting";
}
