import type { StudioPhoto } from "../../studio/photos";
import { nearCheck, offInOrder, QUIET, TIPS, type CheckAnswer } from "../checks";

/** What the seller is told about a photo just taken. Only from checks that ran; never a score, never "perfect". */

/** What the live checks said when the shutter was pressed. */
export interface TakenWith {
  /** The worst thing that matters: a few words for the preview, and what to do about it. */
  fault?: { short: string; text: string };
  /** Every tip that was off then, worst first, for the large view. */
  notes: string[];
  /**
   * The saved photo's own sharpness: "reading" until it's known, "read" once it is, "unread" if this phone couldn't.
   * A tick waits for "read": the live view can look sharp when the photo isn't.
   */
  saved: "reading" | "read" | "unread";
}

// Each names the photo: the labels above the line are about the live picture, which may be fine again
const CUT_OFF = { short: "Cut off?", text: "Part of the item may be cut off: step back and take it again" };
const LEFT_OUT = { short: "Take a look", text: "We left out something beside your item." };
const CUT_THIN = { short: "Take a look", text: "We cut off something thin at the box, like a cable." };
const WHOLE = "If it belongs to your item, tap Edit photo and use the whole photo";
const NOTHING = { short: "Not in the box", text: "We found no item in the box, so the box isn't used." };
const NOT_USED = { short: "Box not used", text: "We couldn't use the box this time. Your photo is fine." };
const EDGES = { short: "Look at edges", text: "Edges may be wrong: take a look" };
const SOFT = { short: "Maybe soft", text: "Photo may be soft: retake?" };
const FAULTS: Partial<Record<CheckAnswer["id"], { short: string; text: string }>> = {
  shake: SOFT,
  blur: SOFT,
  "cut-off": CUT_OFF,
  angle: { short: "Tilted", text: "Photo is tilted: retake?" },
  level: { short: "Tilted", text: "Photo is tilted: retake?" },
};
const TOO_CLOSE = { short: "Too close", text: "Photo was too close to be sharp: move back and retake?" };

/** `near`: the distance LiDAR measured (never one picked by hand) and the closest the lens can focus, in metres, where the phone gave both. */
export function takenWith(answers: CheckAnswer[], near: { distanceM?: number; minFocusM?: number } = {}, saved: TakenWith["saved"] = "reading"): TakenWith {
  // The photo's own numbers have the last word on too close; without them, the live check's. Never "Move closer" with it
  const close = (nearCheck(near.distanceM, near.minFocusM) ?? answers.find((a) => a.id === "near"))?.ok === false;
  const all = offInOrder(answers), tooBig = all.includes("cut-off") || all.includes("box");
  // One thing to do: an item past the photo's edge is past the box too, and one too big for either never gets "Move closer"
  const off = all.filter((id) => id !== "near" && !((close || tooBig) && id === "small") && !(id === "box" && all.includes("cut-off")));
  const worst = off.find((id) => !QUIET.has(id));
  const tips = off.filter((id) => id !== "motion").map((id) => FAULTS[id]?.text ?? answers.find((a) => a.id === id && !a.ok)?.tip);
  const notes = [...new Set([close ? TOO_CLOSE.text : undefined, ...tips].filter((t): t is string => !!t))];
  return { fault: close ? TOO_CLOSE : worst && FAULTS[worst], notes, saved };
}

/**
 * From this share of one side on, the item probably runs out of the picture, and the cutout may miss a part of it.
 * Provisional, from 12 photos: the one cut off touched 33% of a side, the others at most 5% (mostly cables).
 */
export const CONTACT = 0.15;
const cutOff = (photo: StudioPhoto) => photo.status === "ready" && !photo.stopped && !!photo.cutoutRevision && (photo.edgeContact ?? 0) >= CONTACT;

/** What the server found at the box, for the cutout that shows. */
const boxed = (photo: StudioPhoto) => (photo.boxResult?.revision === photo.cutoutRevision ? photo.boxResult : undefined);

const edgesInDoubt = (photo: StudioPhoto) => !!photo.edgeCheck?.check && photo.edgeCheck.revision === photo.cutoutRevision;

/**
 * What else to say in the large view, under the result: never "Move closer" for an item that doesn't fit, and still the
 * edges, for a seller who can't step back.
 */
export function notesOf(photo: StudioPhoto, taken: TakenWith | undefined, text: string): string[] {
  const said = taken?.notes ?? [];
  const tooBig = text === CUT_OFF.text || said.includes(TIPS.box) || said.includes(CUT_OFF.text) || cutOff(photo);
  const notes = said.filter((n) => n !== text && !(n === TIPS.small && tooBig));
  return cutOff(photo) && edgesInDoubt(photo) ? [EDGES.text, ...notes] : notes;
}

/** The answers again, once the blur check has read a small copy of the saved photo: that photo's word counts. */
export function afterSaving(answers: CheckAnswer[], saved: CheckAnswer | undefined): CheckAnswer[] {
  if (!saved) return answers;
  if (!saved.ok) return [...answers.filter((a) => a.id !== "blur"), saved];
  // Clearly sharp after all takes back the live view's blur; anything less certain leaves it standing. A phone that was
  // turning stays a maybe: a small copy looks sharp when the full photo is a little smeared
  return saved.crisp ? [...answers.filter((a) => a.id !== "blur"), saved] : answers;
}

/** good: the cutout is there and no check found anything. look: it's there, with a finding. plain: there, but nothing to say about how it is. */
export type Sign = "working" | "waiting" | "good" | "look" | "failed" | "plain";
export interface ShotResult {
  sign: Sign;
  /** Under the preview: one short line. */
  short: string;
  /** In full, for the big line and the large view. */
  text: string;
  /** Small, under it. */
  more?: string;
}

/** Where a photo is, by the server's own word, with what the checks said when it was taken. */
export function shotResult(photo: StudioPhoto, taken?: TakenWith): ShotResult {
  const say = (sign: Sign, short: string, text = short): ShotResult => ({ sign, short, text });
  switch (photo.status) {
    case "uploading":
      return photo.note && photo.note !== "Adding…" ? say("waiting", "Waiting", photo.note) : say("working", "Sending…", "Sending the photo…");
    case "waiting":
      if (photo.note) return say("waiting", "Waiting", photo.note);
      if (photo.waitReason === "low_memory") return say("waiting", "Waiting", "Waiting for room");
      return (photo.ahead ?? 0) > 0 ? say("waiting", "Waiting", "Waiting its turn") : say("working", "Cutting out", "Removing background…");
    case "removing":
      if (photo.note) return say("waiting", "Waiting", photo.note);
      return photo.stage === "edges" ? say("working", "Cleaning edges", "Cleaning the edges…") : say("working", "Cutting out", "Removing background…");
    case "failed":
      return photo.imageId ? say("failed", "Couldn't cut out", "Couldn't remove the background") : say("failed", "Not sent", "The photo wasn't sent");
    case "ready":
      if (photo.stopped || !photo.cutoutRevision) return say("plain", "Photo kept", "Background kept");
      // Before the edges: stepping back is what helps, and a cut-off item often has doubtful edges too
      if (boxed(photo)?.error || (photo.boxRefused && !boxed(photo))) return say("look", NOT_USED.short, NOT_USED.text);
      if (boxed(photo)?.empty) return { ...say("look", NOTHING.short, NOTHING.text), more: "Check the cutout, or take it again with the item in the box" };
      if (cutOff(photo)) return say("look", CUT_OFF.short, CUT_OFF.text);
      if (edgesInDoubt(photo)) return say("look", EDGES.short, EDGES.text);
      // The live check's own "cut off" stands even if the server measured little contact: a cutout that lost the part
      // at the edge touches it less too, so a low figure doesn't prove the item fits
      if (taken?.fault) return say("look", taken.fault.short, taken.fault.text);
      // An item that only reaches the box is kept whole, and nearly every one does: nothing to say
      if (boxed(photo)?.cut?.length) return { ...say("look", CUT_THIN.short, CUT_THIN.text), more: WHOLE };
      if (boxed(photo)?.left_out) return { ...say("look", LEFT_OUT.short, LEFT_OUT.text), more: WHOLE };
      if (taken?.saved === "reading") return say("working", "Checking", "Checking the photo…");
      // The edge check misses some bad cutouts, so even a tick asks for a look
      return { ...say(taken?.saved === "unread" ? "plain" : "good", "Cutout ready", "Background removed"), more: "Take a quick look at the edges before you post" };
  }
}

/** Which photo the preview is about: the newest, unless that one is settled and an earlier one failed. */
export function shownShot<T extends { result: ShotResult }>(shots: T[]): T | undefined {
  const newest = shots.at(-1);
  if (!newest || newest.result.sign === "working" || newest.result.sign === "failed") return newest;
  return shots.findLast((s) => s.result.sign === "failed") ?? newest;
}
