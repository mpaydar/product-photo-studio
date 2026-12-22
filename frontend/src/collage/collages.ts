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
}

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
  };
});
