import type { EditState } from "../editor/editState";
import { EditSaver, loadLocalEdit } from "./edits";

/** An open editor of a photo. */
export interface OpenEditor {
  state: () => EditState;
  /** As one undo step. */
  apply: (next: EditState) => void;
}
const editors = new Map<string, OpenEditor>();

/** Until the function it gives is called, answers of an earlier, closed editor of the photo go here. */
export function openEditor(photoKey: string, editor: OpenEditor): () => void {
  editors.set(photoKey, editor);
  return () => {
    if (editors.get(photoKey) === editor) editors.delete(photoKey);
  };
}

const now = (photoKey: string) => editors.get(photoKey)?.state() ?? loadLocalEdit(photoKey);

/**
 * A tap whose answer came after its editor had closed: into the photo's open editor or its saved edit, if
 * that is still on the cutout it was `sent` for. Gives the new edit, or nothing when it doesn't fit any more.
 */
export function landAfterLeaving(photoKey: string, imageId: string, sent: number, change: (edit: EditState) => EditState): EditState | undefined {
  const edit = now(photoKey);
  if (!edit || edit.source.cutoutRevision !== sent) return undefined;
  const next = change(edit);
  const open = editors.get(photoKey);
  if (open) open.apply(next);
  else new EditSaver(photoKey, imageId, () => {}).save(next);
  return next;
}
