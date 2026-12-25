/**
 * The shot checks' shared shape (the live checks themselves come in a later slice, from Habibi's piece): each looks
 * at a small frame and says ok, or gives one tip. The screen shows one tip at a time, the most important first.
 */
export const CHECK_IDS = ["blur", "dark", "bright", "glare", "low-contrast", "small", "cut-off"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export interface CheckAnswer {
  id: CheckId | "level" | "angle";
  ok: boolean;
  /** Short, what to do: "Hold still", "Add light". Only when not ok. */
  tip?: string;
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
 * edges; light barely changes the cutout, so its tips come last and stay gentle.
 */
const ORDER: CheckAnswer["id"][] = ["blur", "cut-off", "small", "low-contrast", "angle", "level", "glare", "dark", "bright"];

export const TIPS: Record<CheckId, string> = {
  blur: "Hold still: the photo is blurry",
  dark: "Add light: it's too dark",
  bright: "Too bright: move out of direct light",
  glare: "Glare on the item: tilt it or move the light",
  "low-contrast": "Use a plain background in a different shade than the item",
  small: "Move closer: fill the box",
  "cut-off": "Step back: part of the item is cut off",
};

/** The one tip to show, and whether everything is right (Ready). */
export function pickTip(answers: CheckAnswer[]): { tip?: string; ready: boolean } {
  const bad = answers.filter((a) => !a.ok).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return { tip: bad[0]?.tip, ready: answers.length > 0 && bad.length === 0 };
}
