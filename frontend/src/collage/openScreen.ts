import type { History } from "../lib/history";
import type { SavedCollage } from "./collages";
import type { PictureState } from "./pictureState";
import { meetCopy } from "./retaken";
import { serialsOf } from "./serials";

/** What the open screen last stored, as JSON: a stored copy that differs came from elsewhere. */
export interface ScreenSeen {
  written: string;
}

/**
 * One step of the open screen's sync with the stored collage: saved as it changes, and a copy stored by anyone else
 * (another tab, this tab's refused save, a refresh) taken in. Unchanged here since its last write, the screen takes
 * that copy as it is; changed here too, the two meet (meetCopy), and the met copy is stored. Every Undo and Redo step
 * meets it either way, so no step brings back what another device hid, or a retaken photo's old covers or cutout.
 * Only one side ever writes back, so two open tabs never keep answering each other.
 */
export function syncScreen(h: History<PictureState>, stored: SavedCollage | undefined, seen: ScreenSeen): { history: History<PictureState>; write?: PictureState } {
  if (!stored?.picture) return { history: h };
  const there = JSON.stringify(stored.picture), mine = JSON.stringify(h.present);
  if (there === mine) {
    seen.written = there;
    return { history: h };
  }
  if (there === seen.written) {
    seen.written = mine;
    return { history: h, write: h.present };
  }
  const other = stored.picture;
  const waiting = new Set(serialsOf(other).waiting);
  const retaken = (stored.merged?.retaken ?? []).filter((id) => waiting.has(id));
  const meet = (p: PictureState) => meetCopy(p, other, retaken, true).picture;
  const changedHere = mine !== seen.written;
  const present = changedHere ? meet(h.present) : other;
  const history = { ...h, past: h.past.map(meet), present, future: h.future.map(meet) };
  seen.written = JSON.stringify(present);
  return changedHere && seen.written !== there ? { history, write: present } : { history };
}

/**
 * The photo list's cutout for a layer (withArrivedCutouts), never one of a picture the photo no longer shows (`stale`,
 * kept with the collage when a retake was met): the list may still hold it until it is brought up to date.
 */
export function freshRevision(photo: { imageId?: string; cutoutRevision?: number | null } | undefined, stale: Record<string, number[]> = {}): number | undefined {
  const revision = photo?.cutoutRevision ?? undefined;
  return revision !== undefined && !(photo?.imageId && stale[photo.imageId]?.includes(revision)) ? revision : undefined;
}
