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
export const useCollages = create<CollagesState>((set, get) => {
  const save = () => {
    try {
      localStorage.setItem(LIST, JSON.stringify(get().collages));
    } catch {
      // Storage full or off: the collage still works until the page is closed
    }
  };
  const patch = (key: string, changes: Partial<SavedCollage>) => {
    set({ collages: get().collages.map((c) => (c.key === key ? { ...c, ...changes } : c)) });
    save();
  };
  return {
    collages: read(),
    start: (pending) => {
      const key = `c-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;
      set({ collages: [{ key, pending, updatedAt: Date.now() }, ...get().collages] });
      save();
      return key;
    },
    update: (key, picture) => patch(key, { picture, pending: undefined, updatedAt: Date.now() }),
    setThumb: (key, thumb) => patch(key, { thumb }),
    remove: (key) => {
      set({ collages: get().collages.filter((c) => c.key !== key) });
      save();
    },
  };
});
