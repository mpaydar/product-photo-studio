import type { StudioPhoto } from "../../studio/photos";
import { nearCheck, offInOrder, QUIET, type CheckAnswer } from "../checks";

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
const SOFT = { short: "Maybe soft", text: "Photo may be soft: retake?" };
const FAULTS: Partial<Record<CheckAnswer["id"], { short: string; text: string }>> = {
  shake: SOFT,
  blur: SOFT,
  "cut-off": { short: "Cut off", text: "Item is cut off in the photo: retake?" },
  angle: { short: "Tilted", text: "Photo is tilted: retake?" },
  level: { short: "Tilted", text: "Photo is tilted: retake?" },
};
const TOO_CLOSE = { short: "Too close", text: "Photo was too close to be sharp: move back and retake?" };

/** `near`: the distance LiDAR measured (never one picked by hand) and the closest the lens can focus, in metres, where the phone gave both. */
export function takenWith(answers: CheckAnswer[], near: { distanceM?: number; minFocusM?: number } = {}, saved: TakenWith["saved"] = "reading"): TakenWith {
  // The photo's own numbers have the last word on too close; without them, the live check's. Never "Move closer" with it
  const close = (nearCheck(near.distanceM, near.minFocusM) ?? answers.find((a) => a.id === "near"))?.ok === false;
  const off = offInOrder(answers).filter((id) => id !== "near" && !(close && id === "small"));
  const worst = off.find((id) => !QUIET.has(id));
  const tips = off.filter((id) => id !== "motion").map((id) => FAULTS[id]?.text ?? answers.find((a) => a.id === id && !a.ok)?.tip);
  const notes = [...new Set([close ? TOO_CLOSE.text : undefined, ...tips].filter((t): t is string => !!t))];
  return { fault: close ? TOO_CLOSE : worst && FAULTS[worst], notes, saved };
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
      if (photo.edgeCheck?.check && photo.edgeCheck.revision === photo.cutoutRevision) return say("look", "Look at edges", "Edges may be wrong: take a look");
      if (taken?.fault) return say("look", taken.fault.short, taken.fault.text);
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
