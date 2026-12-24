import { readEditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { localEdit, setSavedEdit } from "../studio/edits";
import { getEdit } from "../studio/server";

/**
 * Before a collage opens: each photo's edit as the server has it, when this browser's copy is older (changed on
 * another device) or of the photo before a retake there. The collage takes each photo's covers from these, so an old
 * photo's covers never come back in the wrong place. Answers the photos that were retaken elsewhere (by key).
 * A photo the server can't be asked about keeps this browser's copy, and is named in `unasked` (by key).
 */
export async function freshenEdits(photos: { key: string; imageId: string }[], get = getEdit, unasked: string[] = []): Promise<string[]> {
  const retaken: string[] = [];
  await Promise.all(photos.map(async ({ key, imageId }) => {
    // Answered "not there" (a photo deleted or expired) is an answer: the collage keeps its own copy, no warning
    const saved = await get(imageId).catch((err: unknown) => {
      if (!(err instanceof ApiError && err.status === 404)) unasked.push(key);
      return undefined;
    });
    if (!saved || saved.revision <= 0 || saved.state === null) return;
    const theirs = readEditState(saved.state);
    const here = localEdit(key);
    if (!here) return;
    // Retaken: another original, or #176's stopgap until photos carry a picture number: the server resets a retaken
    // photo's source to removeBackground alone, which this app never saves. Only when newer than this browser's copy,
    // so a retake made here, whose new covers may not be sent yet, isn't taken for one made elsewhere
    const source = (saved.state as { source?: object } | null)?.source;
    const reset = saved.revision > here.base && !!source && !("cutoutRevision" in source);
    const other = here.state.source.originalRevision !== theirs.source.originalRevision || reset;
    // Changed here and not sent: it stays, unless it's of the old photo (as the editor does: a retake wins)
    if (here.unsent && !other) return;
    // Not newer than what this browser has: an answer to a read made before a save here can arrive after it (Arshia)
    if (!other && saved.revision <= here.base) return;
    setSavedEdit(key, theirs, saved.revision);
    if (other) retaken.push(key);
  }));
  return retaken;
}
