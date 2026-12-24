import { edit, withCutout } from "../editor/editState";
import { designOf } from "./build";
import type { PictureState } from "./pictureState";

/**
 * A cutout that arrives is used by the layers that have none yet. `revisionOf` answers the photo list's version by photo
 * key. A version that's there is never swapped: Tap makes a newer one the list may not know, and with the list's what was
 * tapped away would show again. A retake takes the layer's version out itself, so the new photo's comes in here.
 */
export function withArrivedCutouts(p: PictureState, revisionOf: (photoKey: string) => number | undefined): PictureState {
  let changed = false;
  const layers = p.layers.map((l) => {
    const revision = revisionOf(designOf(p).photoKeys[l.id]);
    if (!revision || l.edit.source.cutoutRevision !== null) return l;
    changed = true;
    const removeBackground = l.edit.source.removeBackground || (p.kind === "group" && l.kind === "photo");
    return { ...l, edit: edit(withCutout(l.edit, revision), { source: { ...l.edit.source, cutoutRevision: revision, removeBackground } }) };
  });
  return changed ? { ...p, layers } : p;
}
