import { create } from "zustand";
import { readEditState, type EditState } from "../editor/editState";
import { deleteImage, listImages, removeBg, uploadFiles } from "../lib/api";
import { ApiError } from "../lib/http";
import type { ImageEntry } from "../lib/types";

export interface StudioPhoto {
  /** Stays the same from the moment the photo is picked, before the server has given it an id. */
  key: string;
  name: string;
  imageId?: string;
  /** The picked file, so the photo shows before it is uploaded. Gone after a reload. */
  file?: File;
  status: "uploading" | "waiting" | "removing" | "ready" | "failed";
  error?: string;
  /** Server revision of the cutout. */
  cutoutRevision?: number;
  /** When background removal began, in ms. */
  startedAt?: number;
  /** Small picture of the edited photo. */
  thumb?: string;
}

const LIST = "studio.photos";
/** By photo key, so edits survive when a photo has to be uploaded again. */
const editKey = (key: string) => `studio.edit.${key}`;
/** Longer than background removal takes, so a reloaded page waits for it instead of starting it twice. */
const REMOVAL_LIMIT_MS = 5 * 60_000;
const POLL_MS = 3000;
/** Failed checks in a row before saying that the server has stopped. */
const MAX_FAILED_POLLS = 10;

/** Storage can be full or switched off. The app still works then, but forgets the edits on reload. */
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // See above
  }
}
function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

export const saveEdit = (key: string, state: EditState) => save(editKey(key), state);

export function loadEdit(key: string): EditState | undefined {
  const saved = read(editKey(key));
  try {
    return saved === null ? undefined : readEditState(saved);
  } catch {
    return undefined;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const messageOf = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");

/** The server lost the photo, for example because it restarted. */
class PhotoGoneError extends Error {}

/** Phones drop requests when the screen locks, but the server carries on. This picks up its result. */
async function waitForCutout(imageId: string, until: number): Promise<number> {
  let failedPolls = 0;
  while (Date.now() < until) {
    let images: ImageEntry[] | undefined;
    try {
      images = await listImages();
      failedPolls = 0;
    } catch {
      failedPolls += 1;
      if (failedPolls >= MAX_FAILED_POLLS) throw new Error("The server stopped responding. Your edits are kept.");
    }
    if (images) {
      const image = images.find((i) => i.image_id === imageId);
      if (!image) throw new PhotoGoneError();
      if (image.version_revisions?.nobg) return image.version_revisions.nobg;
    }
    await sleep(POLL_MS);
  }
  throw new Error("Removing the background took too long.");
}

async function makeCutout(imageId: string, startedAt: number, alreadyRunning: boolean): Promise<number> {
  const until = startedAt + REMOVAL_LIMIT_MS;
  if (alreadyRunning) return waitForCutout(imageId, until);
  for (;;) {
    try {
      const result: ImageEntry = await removeBg(imageId, null, null);
      return result.version_revisions?.nobg ?? 1;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.status === 503 && Date.now() < until) await sleep(err.retryAfterMs ?? 10_000);
      else if (err.status === 0 || err.status === 502 || err.status === 504) return waitForCutout(imageId, until);
      else if (err.status === 404) throw new PhotoGoneError();
      else throw err;
    }
  }
}

interface PhotosState {
  photos: StudioPhoto[];
  loaded: boolean;
  /** About adding photos, such as files that can't be used. */
  problem?: string;
  load: () => Promise<void>;
  /** Shows the photos at once and uploads them in the background. Returns their keys. */
  add: (files: File[]) => string[];
  retry: (key: string) => void;
  remove: (key: string) => Promise<void>;
  setThumb: (key: string, thumb: string) => void;
  clearProblem: () => void;
}

export const usePhotos = create<PhotosState>((set, get) => {
  const patch = (key: string, changes: Partial<StudioPhoto>) => {
    set({ photos: get().photos.map((p) => (p.key === key ? { ...p, ...changes } : p)) });
    remember();
  };
  const remember = () =>
    save(
      LIST,
      get()
        .photos.filter((p) => p.imageId)
        .map(({ key, name, imageId, cutoutRevision, startedAt, thumb }) => ({
          key, name, imageId, cutoutRevision, startedAt, thumb,
        })),
    );
  const find = (key: string) => get().photos.find((p) => p.key === key);

  // The server runs one model at a time, so photos wait here in the order they were added
  let removals: Promise<unknown> = Promise.resolve();
  const queueRemoval = (key: string) => {
    removals = removals.then(async () => {
      const photo = find(key);
      if (!photo?.imageId) return;
      const running = photo.startedAt !== undefined && Date.now() - photo.startedAt < REMOVAL_LIMIT_MS;
      const startedAt = running ? photo.startedAt! : Date.now();
      patch(key, { status: "removing", startedAt, error: undefined });
      try {
        const cutoutRevision = await makeCutout(photo.imageId, startedAt, running);
        patch(key, { status: "ready", cutoutRevision, startedAt: undefined });
      } catch (err) {
        if (!(err instanceof PhotoGoneError)) {
          patch(key, { status: "failed", error: messageOf(err), startedAt: undefined });
        } else if (photo.file) {
          // Without an id, trying again uploads the photo once more
          const error = "The server restarted before your photo was finished. Your edits are kept.";
          patch(key, { status: "failed", error, startedAt: undefined, imageId: undefined, cutoutRevision: undefined });
        } else {
          const error = "The server no longer has this photo. Please add it again.";
          patch(key, { status: "failed", error, startedAt: undefined });
        }
      }
    });
  };

  const upload = async (key: string) => {
    const file = find(key)?.file;
    if (!file) return;
    patch(key, { status: "uploading", error: undefined });
    try {
      const { images, problem } = await uploadFiles([file]);
      if (images.length === 0) {
        // Unusable file: nothing to edit, so it leaves the list and the start screen explains why
        set({ photos: get().photos.filter((p) => p.key !== key), problem });
        return;
      }
      if (!find(key)) return void deleteImage(images[0].image_id).catch(() => undefined);
      patch(key, { imageId: images[0].image_id, status: "waiting" });
      queueRemoval(key);
    } catch (err) {
      patch(key, { status: "failed", error: messageOf(err) });
    }
  };

  let loading: Promise<void> | undefined;
  return {
    photos: [],
    loaded: false,

    load: () =>
      (loading ??= (async () => {
        const saved = read(LIST);
        let known = (Array.isArray(saved) ? saved : []) as Omit<StudioPhoto, "status">[];
        try {
          const images = known.length > 0 ? await listImages() : [];
          const before = known.length;
          known = known.flatMap((photo) => {
            const image = images.find((i) => i.image_id === photo.imageId);
            if (!image) {
              localStorage.removeItem(editKey(photo.key));
              return [];
            }
            return [{ ...photo, cutoutRevision: image.version_revisions?.nobg ?? photo.cutoutRevision }];
          });
          const lost = before - known.length;
          if (lost > 0) {
            set({ problem: `The server no longer has ${lost === 1 ? "1 of your photos" : `${lost} of your photos`}. Please add ${lost === 1 ? "it" : "them"} again.` });
          }
        } catch (err) {
          set({ problem: messageOf(err) });
        }
        const photos = known.map((p): StudioPhoto => ({ ...p, status: p.cutoutRevision ? "ready" : "waiting" }));
        // Photos may have been added while the list was loading
        set({ photos: [...get().photos, ...photos], loaded: true });
        remember();
        for (const photo of photos) if (photo.status === "waiting") queueRemoval(photo.key);
      })()),

    add: (files) => {
      const added = files.map(
        (file): StudioPhoto => ({ key: crypto.getRandomValues(new Uint32Array(2)).join("-"), name: file.name, file, status: "uploading" }),
      );
      set({ photos: [...added, ...get().photos], problem: undefined });
      void (async () => {
        for (const { key } of added) await upload(key);
      })();
      return added.map((p) => p.key);
    },

    retry: (key) => {
      const photo = find(key);
      if (!photo) return;
      if (!photo.imageId) return void upload(key);
      patch(key, { status: "waiting", error: undefined });
      queueRemoval(key);
    },

    remove: async (key) => {
      const photo = find(key);
      if (!photo) return;
      try {
        if (photo.imageId) {
          await deleteImage(photo.imageId);
        }
        localStorage.removeItem(editKey(key));
        set({ photos: get().photos.filter((p) => p.key !== key) });
        remember();
      } catch (err) {
        set({ problem: messageOf(err) });
      }
    },

    setThumb: (key, thumb) => patch(key, { thumb }),
    clearProblem: () => set({ problem: undefined }),
  };
});
