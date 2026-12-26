import type { EditState } from "../editor/editState";
import { ApiError, request } from "../lib/http";
import { readBox, type ItemBox } from "./itemBox";

/** The box a cutout version was made with, and what it did. */
export interface BoxResult {
  box: ItemBox;
  /** A thin part that runs out of the photo, such as a cable, was cut at the box. */
  cut: boolean;
  /** A separate piece beside the item was left out. */
  leftOut: boolean;
  /** Nothing was found in the box, so it wasn't used. */
  empty: boolean;
  /** The server couldn't put the box on this cutout, which is the whole one; `box` is the one that was wanted. */
  failed: boolean;
}

/** By cutout version: null is the whole photo. A version that isn't there isn't known. */
export type CutoutBoxes = Record<number, BoxResult | null | undefined>;

/** The server's `cutout_boxes`. Undefined from a server without boxes: then nothing about them is offered. */
export function readBoxes(value: unknown): CutoutBoxes | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const out: CutoutBoxes = {};
  for (const [revision, entry] of Object.entries(value)) {
    const { box, cut, left_out, empty, error } = (entry ?? {}) as { box?: unknown; cut?: unknown; left_out?: unknown; empty?: unknown; error?: unknown };
    const read = readBox(box);
    out[Number(revision)] = read && { box: read, cut: Array.isArray(cut) && cut.length > 0, leftOut: left_out === true, empty: empty === true, failed: Boolean(error) };
  }
  return out;
}

export type BoxNoteKind = "failed" | "not-removed" | "nothing" | "cut" | "left-out";

/** The one thing to say. An item that only reaches past the box stays whole, so that is no news. */
export const boxNote = (result: BoxResult | null | undefined): BoxNoteKind | undefined =>
  result?.failed ? "failed" : result?.empty ? "nothing" : result?.cut ? "cut" : result?.leftOut ? "left-out" : undefined;

/** What a message is about: the same after a tap, whose new version keeps the box and what it did. */
export function noteKey(result: BoxResult | null | undefined): string | undefined {
  const kind = boxNote(result);
  return kind && result ? `${kind} ${result.box.x} ${result.box.y} ${result.box.w} ${result.box.h}` : undefined;
}

/** What to say now. `problem`: the box that couldn't be sent, or null when taking it away failed; Fix cutout says that itself while it's open. */
export function noteNow({ active, choosing, problem, result, closed }: {
  active: boolean;
  /** A box is drawn, not sent or not accepted yet. */
  choosing: boolean;
  problem?: { box: ItemBox | null };
  result: BoxResult | null | undefined;
  /** The noteKey of the message the seller closed. */
  closed?: string;
}): BoxNoteKind | undefined {
  if (problem && !active) return problem.box ? "failed" : "not-removed";
  return choosing || closed === noteKey(result) ? undefined : boxNote(result);
}

/** A failure is said at once, whatever tool is open; what the box did can wait until the seller is back. */
export const overAnyTool = (kind: BoxNoteKind): boolean => kind === "failed" || kind === "not-removed";

/** The highest cutout version known here. `seen`: those shown here, which the server's list may not have brought yet. */
export const newestVersion = (boxes: CutoutBoxes | undefined, ...seen: number[]): number => Math.max(...seen, ...Object.keys(boxes ?? {}).map(Number));

/** The server refused because of a newer cutout this page doesn't know, such as a tap on another phone. */
export const changedMeanwhile = (err: unknown): boolean => err instanceof ApiError && err.code === "cutout_changed";

/** What to say when the box couldn't be sent. After cutout_changed, once the newest cutout is on the screen. */
export function boxProblem(err: unknown): string {
  if (changedMeanwhile(err)) return "This cutout was changed somewhere else, so you see the newest one now. Your change isn't in it yet. Please try again.";
  if (err instanceof ApiError && err.code === "picture_changed") return "This photo was retaken somewhere else. Reload the page to see the new one.";
  if (err instanceof ApiError && err.code === "low_memory") return "The app is busy right now. Please try again in a moment.";
  return err instanceof Error ? err.message : "The box couldn't be changed. Try again.";
}

/**
 * Changes the box, or takes it away with null, for the cutout version on the screen: after an Undo an older one than
 * `newest`, the highest known here. Gives the new version.
 */
export async function sendBox(imageId: string, box: ItemBox | null, revision: number, newest: number): Promise<{ revision: number; boxes?: CutoutBoxes }> {
  const res = await request(`/api/images/${encodeURIComponent(imageId)}/box`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ box, revision, newest_revision: newest }),
  });
  const body = (await res.json()) as { revision: number; cutout_boxes?: unknown };
  return { revision: body.revision, boxes: readBoxes(body.cutout_boxes) };
}

/** The boxes as they are now, for a version made by a tap, an edge or another device. */
export async function fetchBoxes(imageId: string): Promise<CutoutBoxes | undefined> {
  return readBoxes(((await (await request(`/api/images/${encodeURIComponent(imageId)}/status`)).json()) as { cutout_boxes?: unknown }).cutout_boxes);
}

/**
 * The edit with the cutout the new box made. The seller's strokes stay: they are drawn over any cutout. Nothing when
 * the edit has gone on to another cutout than the box was `sent` for.
 */
export function withBoxResult(state: EditState, sent: number, revision: number): EditState | undefined {
  if (state.source.cutoutRevision !== sent) return undefined;
  return { ...state, source: { ...state.source, removeBackground: true, cutoutRevision: revision } };
}
