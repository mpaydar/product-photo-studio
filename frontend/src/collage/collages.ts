import { create } from "zustand";
import { readEditState, type EditState } from "../editor/editState";
import { readPictureState, type PictureState } from "./pictureState";

export interface SavedCollage {
  key: string;
  /** Missing while its photos are still being added. */
  picture?: PictureState;
  /** The photos it is made from, until it is made. */
  pending?: string[];
  /** Small picture for the start screen. */
  thumb?: string;
  updatedAt: number;
}

const LIST = "studio.collages";

/** What is stored, as it is: entries this app can't read stay there untouched. */
function stored(): unknown[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LIST) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

/** One stored entry, or null when this app can't read it (made by a newer app, say). */
function readOne(raw: unknown): SavedCollage | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as SavedCollage;
  if (typeof c.key !== "string") return null;
  try {
    return c.picture ? { ...c, picture: readPictureState(c.picture) } : c;
  } catch {
    return null;
  }
}

const read = (): SavedCollage[] => stored().flatMap((raw) => readOne(raw) ?? []);

/**
 * Writes the list, keeping the entries this app can't read.
 * When storage is full, drops the thumbnails of other collages and tries once more.
 * Returns whether it was kept.
 */
export function write(next: SavedCollage[], unreadable: unknown[], keepThumb?: string): boolean {
  const attempt = (list: SavedCollage[]) => {
    try {
      localStorage.setItem(LIST, JSON.stringify([...list, ...unreadable]));
      return true;
    } catch {
      return false;
    }
  };
  if (attempt(next)) return true;
  return attempt(next.map((c) => (c.key === keepThumb || !c.thumb ? c : { ...c, thumb: undefined })));
}

interface CollagesState {
  collages: SavedCollage[];
  /** The last change couldn't be kept in this browser: storage is full or off. */
  full: boolean;
  /** A collage of these photos, made as soon as they are uploaded. */
  start: (photoKeys: string[]) => string;
  update: (key: string, picture: PictureState) => void;
  setThumb: (key: string, thumb: string) => void;
  remove: (key: string) => void;
  /**
   * A photo was retaken: its layers lose what fitted the old pixels (the cutout, brush strokes and covers),
   * as the server does for its collages; frames and labels stay. The layers before are kept for Undo.
   */
  retake: (imageId: string, until: number) => { collages: string[]; coversDropped: number };
  /** Undo of a retake: the layers as they were. */
  undoRetake: (imageId: string) => void;
}

const retakeKey = (imageId: string) => `studio.retake.${imageId}`;
type Before = { until: number; layers: Record<string, Record<string, EditState>> };

/** The seller's collages. Kept in this browser until they are saved on the server. */
export const useCollages = create<CollagesState>((set) => {
  // Every change is made to what is stored now, so two open tabs never undo each other's collages
  const change = (update: (list: SavedCollage[]) => SavedCollage[], key?: string) => {
    const raw = stored();
    const unreadable = raw.filter((r) => readOne(r) === null);
    const next = update(raw.flatMap((r) => readOne(r) ?? []));
    // Not kept, the collage still works until the page is closed; the screen says so
    const kept = write(next, unreadable, key);
    set({ collages: kept ? read() : next, full: !kept });
  };
  window.addEventListener("storage", (e) => {
    if (e.key === LIST) set({ collages: read() });
  });
  const patch = (key: string, changes: Partial<SavedCollage>) =>
    change((list) => list.map((c) => (c.key === key ? { ...c, ...changes } : c)), key);
  return {
    collages: read(),
    full: false,
    start: (pending) => {
      const key = `c-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;
      change((list) => [{ key, pending, updatedAt: Date.now() }, ...list], key);
      return key;
    },
    update: (key, picture) => patch(key, { picture, pending: undefined, updatedAt: Date.now() }),
    setThumb: (key, thumb) => patch(key, { thumb }),
    remove: (key) => change((list) => list.filter((c) => c.key !== key)),

    retake: (imageId, until) => {
      const before: Before = { until, layers: {} };
      let coversDropped = 0;
      change((list) => list.map((c) => {
        if (!c.picture?.layers.some((l) => l.photo.imageId === imageId)) return c;
        before.layers[c.key] = {};
        const layers = c.picture.layers.map((l) => {
          if (l.photo.imageId !== imageId) return l;
          before.layers[c.key][l.id] = l.edit;
          coversDropped += l.edit.covers?.length ?? 0;
          const edit = readEditState({
            ...l.edit, brush: [], ...(l.edit.covers !== undefined && { covers: [] }),
            source: { removeBackground: l.edit.source.removeBackground, originalRevision: null, cutoutRevision: null },
          });
          return { ...l, edit };
        });
        // Its old thumbnail shows the old photo
        return { ...c, picture: { ...c.picture, layers }, thumb: undefined, updatedAt: Date.now() };
      }));
      try {
        localStorage.setItem(retakeKey(imageId), JSON.stringify(before));
      } catch {
        // Storage full: Undo brings back the photo, and these layers keep the new one
      }
      return { collages: Object.keys(before.layers), coversDropped };
    },

    undoRetake: (imageId) => {
      let before: Before | undefined;
      try {
        before = JSON.parse(localStorage.getItem(retakeKey(imageId)) ?? "null") ?? undefined;
        localStorage.removeItem(retakeKey(imageId));
      } catch {
        before = undefined;
      }
      if (!before) return;
      const kept = before.layers;
      change((list) => list.map((c) => {
        const layers = kept[c.key];
        if (!layers || !c.picture) return c;
        return { ...c, thumb: undefined, updatedAt: Date.now(), picture: { ...c.picture, layers: c.picture.layers.map((l) => (layers[l.id] ? { ...l, edit: readEditState(layers[l.id]) } : l)) } };
      }));
    },
  };
});
