import { edit, keepLook, readEditState, type EditState } from "../editor/editState";
import type { HiddenParts, LocalEdit, Versions } from "./edits";
import { fits } from "./picture";
import { hidesSomething, judge } from "./repair";
import { presentPicture, type SavedEdit } from "./server";

/** What the server's edit and this device's copy are to each other, before their revisions or changes are compared. */
export type Sorted =
  /** Both are of the picture the photo shows now, or an older server doesn't say: they meet as always. */
  | { kind: "fits" }
  /** This device's copy is of another picture, or can't be told and has nothing unsent: the server's edit, if it has one. `told`: say so. */
  | { kind: "theirs"; state?: EditState; told: boolean }
  /** The server's edit was damaged before pictures were numbered; `state` takes its place (repair.ts). */
  | { kind: "save"; state: EditState; told: boolean }
  | { kind: "ask"; question: Versions | HiddenParts }
  /** The seller has to look at it on the new picture's cutout, which is being made. */
  | { kind: "wait" };

/** The look with its cutout or repaired original of an earlier picture replaced by the present one's. What it hides stays. */
const moved = (state: EditState, cutout: number | undefined): EditState =>
  readEditState({ ...state, source: { removeBackground: state.source.removeBackground, originalRevision: null, cutoutRevision: cutout ?? null } });

/** The look alone, on the present picture: nothing hidden, turned or cropped, as after a retake. */
export function onlyLook(state: EditState): EditState {
  const { removeBackground, cutoutRevision } = state.source;
  return edit(keepLook(state).state, { source: { removeBackground, originalRevision: null, cutoutRevision } });
}

/** Throws when the server can't be asked and the answer depends on it. */
export async function sortOut(imageId: string, saved: SavedEdit, local: LocalEdit | undefined): Promise<Sorted> {
  const { picture, revision } = saved;
  if (picture === undefined) return { kind: "fits" };
  const newer = revision > 0 && saved.state !== null ? readEditState(saved.state) : undefined;
  // This device's own number: the server's edit is the one it was checked with, or sent
  if (local?.picture === picture && (!newer || local.base === revision)) return { kind: "fits" };
  if (!newer && !local) return { kind: "fits" };
  const present = await presentPicture(imageId);
  const { cutouts, cutout, coming } = present;
  const verdict = newer ? judge(newer, picture, cutouts, local) : { kind: "fine" as const };
  // One that isn't coming (background kept, or it failed) is no reason to wait: the look goes without, as after a retake
  const needsCutout = (s: EditState) => s.source.removeBackground && cutout === undefined && coming;

  if (verdict.kind === "copy") return { kind: "save", state: local!.state, told: false };
  if (verdict.kind !== "fine") {
    const there = moved(newer!, cutout);
    if (verdict.kind === "repair") return { kind: "save", state: onlyLook(there), told: true };
    if (needsCutout(newer!)) return { kind: "wait" };
    if (verdict.about === "hiddenParts") return { kind: "ask", question: { kind: "hiddenParts", state: there, revision, picture } };
    const certain = fits({ picture: local!.picture, ...local!.state.source }, picture, cutouts) === "yes";
    return { kind: "ask", question: { kind: "versions", here: certain ? local!.state : moved(local!.state, cutout), there, revision, picture, readAgain: true, ...(!certain && { maybeRetaken: true as const }) } };
  }

  if (!local) return { kind: "fits" };
  const fit = fits({ picture: local.picture, ...local.state.source }, picture, cutouts);
  if (fit === "yes") return { kind: "fits" };
  if (fit === "no") return { kind: "theirs", state: newer, told: true };
  // Nobody can tell. The same revision as the server's present edit, and it names no picture: they agree
  const { cutoutRevision: cut, originalRevision: original } = local.state.source;
  const named = cut !== null || original !== null;
  if (!named && newer && local.base === revision) return { kind: "fits" };
  if (!local.unsent) return { kind: "theirs", state: newer, told: false };
  const here = named ? moved(local.state, cutout) : local.state;
  if (!hidesSomething(local.state)) return newer ? { kind: "theirs", state: newer, told: true } : { kind: "save", state: onlyLook(here), told: true };
  if (named && needsCutout(local.state)) return { kind: "wait" };
  if (newer) return { kind: "ask", question: { kind: "versions", here, there: newer, revision, picture, readAgain: true, maybeRetaken: true } };
  return { kind: "ask", question: { kind: "hiddenParts", state: here, revision, picture } };
}
