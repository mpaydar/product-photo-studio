import type { EditState } from "../editor/editState";
import type { Layer } from "./pictureState";
import { namesOf } from "./serials";

/**
 * Erasing makes the cutout see-through, so with the background on, what was erased shows again. Strokes say it for
 * sure. Tap to erase and the edge brush make a new version of the cutout, and nothing tells those from a background
 * removed a second time: "maybe".
 */
export function erasedOn({ brush, source }: Pick<EditState, "brush"> & { source: Pick<EditState["source"], "cutoutRevision"> }): "yes" | "maybe" | undefined {
  if (brush.some((s) => s.mode === "erase")) return "yes";
  return source.cutoutRevision !== null && source.cutoutRevision > 1 ? "maybe" : undefined;
}

/** Whether a photo in the collage shows, or may show, what was erased on it. */
export const showsErased = (l: Layer): "yes" | "maybe" | undefined =>
  l.edit.source.removeBackground ? undefined : erasedOn(l.edit);

export function erasedLine(names: string[], sure: boolean): string {
  const [are, them] = names.length === 1 ? ["is", "it"] : ["are", "them"];
  const shown = `${namesOf(names)} ${are} shown whole now`;
  return sure ? `${shown}, so what you erased on ${them} shows again.` : `${shown}. Anything you erased on ${them} shows again.`;
}

/** Strokes that brought something back paint it from the photo itself. */
export const needsOriginal = (l: Layer): boolean => l.edit.source.removeBackground && l.edit.brush.some((s) => s.mode === "restore");
