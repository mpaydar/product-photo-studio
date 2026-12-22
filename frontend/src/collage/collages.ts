import { create } from "zustand";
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

function read(): SavedCollage[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LIST) ?? "[]") as SavedCollage[];
    return raw.flatMap((c) => {
      try {
        return [c.picture ? { ...c, picture: readPictureState(c.picture) } : c];
      } catch {
        return []; // Made by a newer app: left alone rather than broken
      }
    });
  } catch {
    return [];
  }
}

interface CollagesState {
  collages: SavedCollage[];
  /** A collage of these photos, made as soon as they are uploaded. */
  start: (photoKeys: string[]) => string;
  update: (key: string, picture: PictureState) => void;
  setThumb: (key: string, thumb: string) => void;
  remove: (key: string) => void;
}

/** The seller's collages. Kept in this browser until they are saved on the server. */
export const useCollages = create<CollagesState>((set) => {
  // Every change is made to what is stored now, so two open tabs never undo each other's collages
  const change = (update: (list: SavedCollage[]) => SavedCollage[]) => {
    const next = update(read());
    try {
      localStorage.setItem(LIST, JSON.stringify(next));
    } catch {
      // Storage full or off: the collage still works until the page is closed
    }
    set({ collages: next });
  };
  window.addEventListener("storage", (e) => {
    if (e.key === LIST) set({ collages: read() });
  });
  const patch = (key: string, changes: Partial<SavedCollage>) =>
    change((list) => list.map((c) => (c.key === key ? { ...c, ...changes } : c)));
  return {
    collages: read(),
    start: (pending) => {
      const key = `c-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;
      change((list) => [{ key, pending, updatedAt: Date.now() }, ...list]);
      return key;
    },
    update: (key, picture) => patch(key, { picture, pending: undefined, updatedAt: Date.now() }),
    setThumb: (key, thumb) => patch(key, { thumb }),
    remove: (key) => change((list) => list.filter((c) => c.key !== key)),
  };
});
