import { ApiError } from "../lib/http";

/**
 * The camera's box: it says which thing is the item. One that crosses it stays whole, and the seller is told. Four numbers from 0 to 1 of the upright photo, from its top
 * left. It goes with the photo; the photo itself is never cropped, so the box can be moved or switched off later.
 */
export interface Box { x: number; y: number; w: number; h: number }

/** The frame's share of each side of the picture: about 60% of it, with room on every side. */
export const FILL = 0.78;

const round = (n: number) => Number(n.toFixed(4));

/**
 * The frame as drawn (Guides), in the photo's own numbers. The preview shows the whole picture in the photo's shape,
 * and zoom and turning act on both alike, so its place on the screen is its place in the photo at any zoom, either way up.
 */
export const CAMERA_BOX: Box = { x: round((1 - FILL) / 2), y: round((1 - FILL) / 2), w: FILL, h: FILL };

type Side = "left" | "top" | "right" | "bottom";
/** What the server found at the box, for one cutout version. */
export interface BoxResult {
  revision: number;
  /** The sides the item reaches. It stays whole, so this alone is never said. */
  touches: Side[];
  /** The sides where something thin that runs out of the photo was cut off. */
  cut?: Side[];
  /** A separate thing beside the item was left out. */
  left_out?: boolean;
  /** Nothing was found in the box. */
  empty: boolean;
}

/** The server refused the box, and saved nothing: the photo goes again without it rather than being lost. */
export const badBox = (err: unknown) => err instanceof ApiError && err.code === "invalid_box";

/** With an upload. No box: the whole photo counts, as for every photo that isn't from this camera. */
export function appendBox(form: FormData, box: Box | undefined) {
  if (box) form.append("box", JSON.stringify(box));
}
