import type { EditState } from "../editor/editState";
import { fits, type Copy } from "./picture";

/**
 * Before the server numbered a photo's pictures, another device could save its old look over a retake. What to do with
 * such an edit when its photo is opened:
 * - "fine": it is of the present picture, or names no cutout or repaired original, so nothing can be held against it;
 * - "copy": this device's own copy fits the present picture and hides all that the edit hides: it's used whole;
 * - "repair": surely of an earlier picture, and it hides nothing: its look goes to the new cutout (keepLook);
 * - "ask": the seller decides. What it hides may have been hidden on the NEW photo while its cutout wasn't ready, and
 *   that is never dropped silently. Until then nothing is saved and no file is made. "versions": this device has
 *   another copy to choose from; "hiddenParts": there is only this one.
 */
export type Verdict = { kind: "fine" } | { kind: "copy" } | { kind: "repair" } | { kind: "ask"; about: "versions" | "hiddenParts" };

/** `picture` and `cutouts`: the photo's present number, and the cutouts the server has for it, both read just now. */
export function judge(theirs: EditState, picture: number | undefined, cutouts: number[] | undefined, mine?: { state: EditState; picture?: number }): Verdict {
  const { cutoutRevision: cutout, originalRevision: original } = theirs.source;
  if (picture === undefined) return { kind: "fine" };
  const oldOriginal = original !== null && original <= picture;
  if (!oldOriginal && (cutout === null || fits({ cutoutRevision: cutout }, picture, cutouts) === "yes")) return { kind: "fine" };
  const copy: Copy | undefined = mine && { picture: mine.picture, ...mine.state.source };
  const mineFits = copy && fits(copy, picture, cutouts);
  // A cutout the server doesn't have: of an undone retake, or one no longer kept. What was tapped away may live only there
  const surelyOld = (cutout === null || cutout <= picture) && (original === null || oldOriginal);
  if (mine && mineFits === "yes") return surelyOld && hidesAllOf(mine.state, theirs) ? { kind: "copy" } : { kind: "ask", about: "versions" };
  if (mine && mineFits === "unsure") return { kind: "ask", about: "versions" };
  return surelyOld && !hidesSomething(theirs) ? { kind: "repair" } : { kind: "ask", about: "hiddenParts" };
}

const isFull = ({ crop }: EditState) => crop.x <= 0 && crop.y <= 0 && crop.x + crop.width >= 1 && crop.y + crop.height >= 1;

/** Covers, brush strokes and a crop: each may keep something private out of the picture. A removed background stays removed. */
export const hidesSomething = (state: EditState) => (state.covers ?? []).length > 0 || state.brush.length > 0 || !isFull(state);

/** Whatever `other` hides, `state` hides too, in the same place. */
export function hidesAllOf(state: EditState, other: EditState): boolean {
  const has = <T>(list: T[], all: T[]) => {
    const known = new Set(list.map((x) => JSON.stringify(x)));
    return all.every((x) => known.has(JSON.stringify(x)));
  };
  if (!has(state.covers ?? [], other.covers ?? [])) return false;
  if (other.source.removeBackground && !state.source.removeBackground) return false;
  // Strokes are painted in turn: a later "restore" shows again what an earlier one erased
  if (!other.brush.every((s, i) => JSON.stringify(s) === JSON.stringify(state.brush[i])) || state.brush.slice(other.brush.length).some((s) => s.mode === "restore")) return false;
  if (isFull(other)) return true;
  // A crop is over the turned picture, so two can only be compared when both are turned the same way
  if (JSON.stringify(state.orient) !== JSON.stringify(other.orient)) return false;
  const a = state.crop, b = other.crop, near = 1e-6;
  return a.x >= b.x - near && a.y >= b.y - near && a.x + a.width <= b.x + b.width + near && a.y + a.height <= b.y + b.height + near;
}
