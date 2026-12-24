import type { PictureState } from "./pictureState";
import { withServerCovers } from "./photoCovers";
import { cannotMeet, readAgain } from "./serials";

/**
 * Layers the server reset for a retake made on another device: it writes their source as only removeBackground (no
 * cutout, no original revision), which this app never does. Read from the server's own JSON, before it is filled in.
 */
export function retakenOnServer(raw: unknown): Set<string> {
  const out = new Set<string>();
  const layers = (raw as { layers?: unknown } | null)?.layers;
  if (!Array.isArray(layers)) return out;
  for (const l of layers as { id?: unknown; edit?: { source?: Record<string, unknown> } }[]) {
    const source = l?.edit?.source;
    if (typeof l?.id === "string" && source && typeof source === "object" && !("cutoutRevision" in source)) out.add(l.id);
  }
  return out;
}

/**
 * This device's collage met with a newer server copy. Unchanged here: the server's, whole. Changed here too: what the
 * seller sees here wins, except a layer whose photo was retaken elsewhere, which is the server's (the new photo, its
 * old covers, cutout and strokes gone, as they fitted the old pixels). Either way such layers are read again for
 * serial numbers, and nothing is saved before. `retaken` also counts a layer whose cutout the server no longer has.
 */
export function fromServer(here: PictureState | undefined, server: PictureState, retaken: Set<string>, changedHere: boolean): { picture: PictureState; retaken: string[] } {
  const theirs = new Map(server.layers.map((l) => [l.id, l]));
  const again = new Set(retaken);
  for (const l of here?.layers ?? []) {
    const there = theirs.get(l.id);
    // Cut out here, and the server's copy of the same photo has no cutout: only a retake does that
    if (there && there.photo.imageId === l.photo.imageId && l.edit.source.cutoutRevision !== null && there.edit.source.cutoutRevision === null) again.add(l.id);
  }
  const ids = [...again].filter((id) => theirs.has(id));
  if (!here || !changedHere) return { picture: readAgain(server, ids), retaken: ids };
  const layers = here.layers.map((l) => (ids.includes(l.id) && theirs.get(l.id)!.photo.imageId === l.photo.imageId ? theirs.get(l.id)! : l));
  return { picture: readAgain({ ...here, layers }, ids), retaken: ids };
}

/**
 * This device's collage met with the server's newer copy (after a 409, or a refresh with changes here): fromServer,
 * then, when the seller changed it here too, every cover the server's copy has. So a part hidden on another device stays
 * hidden; a layer too full for both keeps this device's covers and holds Save for the seller to look.
 * The retake sign is #176's (retakenOnServer) until layers carry the photo's picture number (studio/picture.ts).
 */
export function meetServer(here: PictureState | undefined, raw: unknown, server: PictureState, changedHere: boolean): { picture: PictureState; retaken: string[] } {
<<<<<<< HEAD
  const met = fromServer(here, server, retakenOnServer(raw), changedHere);
  if (!here || !changedHere) return met;
  const covered = withServerCovers(met.picture, server);
=======
  return meetCopy(here, server, retakenOnServer(raw), changedHere);
}

/** The same meeting with any newer copy (another tab's, kept in storage), given which of its layers were retaken. */
export function meetCopy(here: PictureState | undefined, other: PictureState, retaken: Iterable<string>, changedHere: boolean): { picture: PictureState; retaken: string[] } {
  const met = fromServer(here, other, new Set(retaken), changedHere);
  if (!here || !changedHere) return met;
  const covered = withServerCovers(met.picture, other);
>>>>>>> 9c910f1bc107275b201b81f185b363a2ec2de4a1
  return { picture: covered.tooMany.length ? cannotMeet(covered.picture, covered.tooMany) : covered.picture, retaken: met.retaken };
}
