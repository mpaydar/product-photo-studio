/** The open or save check's answer (upToDate.ts). */
export type CheckAnswer = "replaced" | "same" | "unchecked";

/**
 * Whether the Save sheet holds every file back: the newest copy couldn't be checked and the seller hasn't said to go
 * on, serials are still being read, or backgrounds are still being removed. Nothing is made, even in the background,
 * and no button downloads, while it holds: a file made on the phone needs no server save, so nothing later stops an
 * older copy (Arshia's reading of 6fdf6bb).
 */
export const holdsFiles = (s: { unverified?: boolean; goOn: boolean; checking: boolean; waiting: number; anyway: boolean }) =>
  (!!s.unverified && !s.goOn) || s.checking || (s.waiting > 0 && !s.anyway);

/** The Save sheet's first warning, from the opening check: a sheet opened at once ("Your collage is ready") has it too. */
export const startsUnverified = (opened?: CheckAnswer) => opened === "unchecked";
