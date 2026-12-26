import type { EditState } from "../editor/editState";
import { request } from "../lib/http";
import { readBox, type ItemBox } from "./itemBox";

/** The box a cutout version was made with, and what it did. */
export interface BoxResult {
  box: ItemBox;
  /** The item reaches past the box, and was kept whole. */
  touches: boolean;
  /** Nothing was found in the box, so it wasn't used. */
  empty: boolean;
}

/** By cutout version: null is the whole photo. A version that isn't there isn't known. */
export type CutoutBoxes = Record<number, BoxResult | null | undefined>;

/** The server's `cutout_boxes`. Undefined from a server without boxes: then nothing about them is offered. */
export function readBoxes(value: unknown): CutoutBoxes | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const out: CutoutBoxes = {};
  for (const [revision, entry] of Object.entries(value)) {
    const { box, touches, empty } = (entry ?? {}) as { box?: unknown; touches?: unknown; empty?: unknown };
    const read = readBox(box);
    out[Number(revision)] = read && { box: read, touches: Array.isArray(touches) && touches.length > 0, empty: empty === true };
  }
  return out;
}

export const boxNote = (result: BoxResult | null | undefined): "reached" | "nothing" | undefined =>
  result?.empty ? "nothing" : result?.touches ? "reached" : undefined;

/** Changes the box, or takes it away with null, for the cutout version on the screen. Gives the new version. */
export async function sendBox(imageId: string, box: ItemBox | null, revision: number): Promise<{ revision: number; boxes?: CutoutBoxes }> {
  const res = await request(`/api/images/${encodeURIComponent(imageId)}/box`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ box, revision }),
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
