import { edit, type EditState } from "../editor/editState";
import { mergeCovers, sameCovers } from "../studio/mergeCovers";
import type { History } from "../lib/history";
import type { PictureState } from "./pictureState";

/**
 * Each layer hides what its photo hides now: the photo's covers are merged into the layer's own (hidden anywhere
 * stays hidden). So serials found after a retake, or brought back by its Undo, are hidden in the collage too, and
 * one the seller chose to show in the editor isn't added (it's no longer in the photo's edit).
 * Only for a layer of the same picture: one that names another original revision of the photo keeps its own.
 * Answers the same picture when nothing changes, so it can run on every render.
 */
export function withPhotoCovers(picture: PictureState, editOf: (imageId: string) => EditState | undefined): { picture: PictureState; tooMany: string[] } {
  let changed = false;
  const tooMany: string[] = [];
  const layers = picture.layers.map((l) => {
    const photo = editOf(l.photo.imageId);
    if (!photo?.covers?.length) return l;
    const here = l.edit.source.originalRevision, there = photo.source.originalRevision;
    if (here !== null && there !== null && here !== there) return l;
    const merged = mergeCovers(l.edit.covers, photo.covers);
    // More than a layer can hold: never some of them; the collage says so and its Save waits
    if (!merged) {
      tooMany.push(l.id);
      return l;
    }
    if (sameCovers(merged, l.edit.covers ?? [])) return l;
    changed = true;
    return { ...l, edit: edit(l.edit, { covers: merged }) };
  });
  return { picture: changed ? { ...picture, layers } : picture, tooMany };
}

/**
 * Met with the server's copy after an edit conflict: what the seller sees here wins, except that a layer keeps every
 * cover the server's copy has (the server hides serials in a collage's photos by itself). Hidden anywhere stays
 * hidden. A layer too full for both is named in tooMany and kept as this device has it: never some of them, and never
 * this device's covers dropped. The caller holds its Save and asks the seller to look (serials.cannotMeet).
 */
export function withServerCovers(here: PictureState, server: PictureState | undefined): { picture: PictureState; tooMany: string[] } {
  if (!server?.layers) return { picture: here, tooMany: [] };
  const theirs = new Map(server.layers.map((l) => [l.id, l]));
  let changed = false;
  const tooMany: string[] = [];
  const layers = here.layers.map((l) => {
    const there = theirs.get(l.id);
    if (!there?.edit.covers?.length || there.photo.imageId !== l.photo.imageId) return l;
    const merged = mergeCovers(l.edit.covers, there.edit.covers);
    if (!merged) {
      tooMany.push(l.id);
      return l;
    }
    if (sameCovers(merged, l.edit.covers ?? [])) return l;
    changed = true;
    return { ...l, edit: edit(l.edit, { covers: merged }) };
  });
  return { picture: changed ? { ...here, layers } : here, tooMany };
}

/**
 * The open collage's own steps (what it draws and saves), each hiding what its photos hide now: the present and
 * every Undo and Redo step, so no Undo brings a serial back. The same history when nothing changes.
 */
export function historyWithPhotoCovers(h: History<PictureState>, editOf: (imageId: string) => EditState | undefined): History<PictureState> {
  const meet = (p: PictureState) => withPhotoCovers(p, editOf).picture;
  const present = meet(h.present), past = h.past.map(meet), future = h.future.map(meet);
  const same = present === h.present && past.every((p, i) => p === h.past[i]) && future.every((p, i) => p === h.future[i]);
  return same ? h : { ...h, past, present, future };
}
