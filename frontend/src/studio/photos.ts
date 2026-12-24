import type { EdgeCheck } from "./edge";
import { create } from "zustand";
import { forgetRicher } from "./richerAuto";
import { deleteImage, listImages, removeBg, restoreImage, uploadFiles } from "../lib/api";
import { ApiError } from "../lib/http";
import { onBack, useConnection, whenBack } from "../lib/connection";
import { forgetEdit, restartEdit, sendUnsent } from "./edits";
import { beganPending, donePending, findArrived, idFor, keepPending, newIdFor, pendingList, randomId, unfinished, type Unfinished } from "./pendingUploads";

/** How long Undo is offered after a delete, unless the server keeps the photos for less. */
export const UNDO_MS = 10_000;
/** Undo ends this long before the server's own time, for the request on its way. */
export const UNDO_MARGIN_MS = 1000;
/** What an older server keeps a deleted photo for, when its answer doesn't say. */
const SERVER_UNDO_MS = 8000;
import { fits } from "./picture";
import { putMemoryAside } from "./textRead";
import { forgetCheck } from "./useTaps";
import { queueCutout, setOriginalStamp, stopCutout, type ServerPhoto } from "./server";
import { onWake, pause, waitUntil } from "./wake";
import { itemIdFor, planGroups } from "../items/grouper";
import type { Item } from "../items/shots";

export interface StudioPhoto {
  /** Stays the same from the moment the photo is picked, before the server has given it an id. */
  key: string;
  name: string;
  imageId?: string;
  /** The picked file, so the photo shows before it is uploaded. Gone after a reload. */
  file?: File;
  status: "uploading" | "waiting" | "removing" | "ready" | "failed";
  error?: string;
  /** It never reached the server for lack of a connection, so trying again can help. */
  unreached?: boolean;
  /** Server revision of the cutout. */
  cutoutRevision?: number;
  /** When background removal began, in ms. */
  startedAt?: number;
  /** Place in the line for background removal. */
  queued?: number;
  /** Photos ahead in the server's queue, when the server has one. */
  ahead?: number;
  /** Full size in pixels, known once uploaded. */
  width?: number;
  height?: number;
  /** Why it is taking longer, such as a lost connection. */
  note?: string;
  /** The server confirmed that it is working, so this page isn't needed until it is done. */
  safe?: boolean;
  /** The person chose to keep the background, so a cutout that still arrives is only held. */
  stopped?: boolean;
  heldCutout?: number;
  /** Shared or downloaded at least once. */
  saved?: boolean;
  /** Small picture of the edited photo. */
  thumb?: string;
  /** When the seller added it, in ms: the one clock for its progress line. */
  addedAt?: number;
  /** Photos added together share this, to count them as one batch. */
  group?: string;
  /** Upload progress in bytes. */
  sent?: number;
  size?: number;
  /** The server's step, when it reports steps. */
  stage?: "queued" | "finding" | "edges";
  /** Why the server holds it back, such as "low_memory". */
  waitReason?: string;
  /** When its cutout was finished, in ms, by the server's word where it gives one. */
  finishedAt?: number;
  /** The detector's listing word for the item, when it has one. Only ever a hint. */
  guess?: string;
  /** Where the outline may be a guess, for the cutout it names. */
  edgeCheck?: EdgeCheck;
  /** When the server keeps the photo until, in ms. */
  expiresAt?: number;
  /** When the photo was last retaken or brought back, in ms: its original's URL carries it. */
  stamp?: number;
  /** Until when the photo before the latest retake can be brought back, in ms. */
  undoUntil?: number;
  /** The file name before the latest retake, which Undo brings back. */
  nameBefore?: string;
  /** The server's number for the picture shown here (picture.ts). */
  picture?: number;
}

/** What the server's status says beyond the cutout: the guess and the expiry. */
const extras = (image: ServerPhoto): Partial<StudioPhoto> => {
  const out: Partial<StudioPhoto> = {};
  if (image.guess_state === "done" && image.guess?.category) out.guess = image.guess.category;
  const expires = Date.parse(image.expires_at ?? "");
  if (!Number.isNaN(expires)) out.expiresAt = expires;
  if (image.edge_check !== undefined) out.edgeCheck = image.edge_check ?? undefined;
  return out;
};

/**
 * What goes when a photo was retaken on another device: all that shows or fits the old picture. Its edit here stays,
 * with its own number, for the editor to say so. The new stamp makes an open editor start afresh (StudioApp).
 */
const retaken = (image: ServerPhoto): Partial<StudioPhoto> => ({
  width: image.width, height: image.height, stamp: Date.now(), file: undefined, thumb: undefined, cutoutRevision: undefined, heldCutout: undefined, guess: undefined,
  finishedAt: undefined, startedAt: undefined, error: undefined, saved: undefined, undoUntil: undefined, nameBefore: undefined, picture: image.picture,
});

/** Retaken on another device: images are fetched anew, and what was found or answered on the old picture doesn't count. */
const startAfresh = (photo: { key: string; imageId?: string }, stamp: number | undefined) => {
  setOriginalStamp(photo.imageId!, stamp);
  // A find on the new picture can have the same id: it would pass for one already handled, and stay visible
  putMemoryAside(photo.key);
  forgetCheck(photo.key);
};

/** Photos sent within this long of the one before came in one go. */
const SAME_BATCH_MS = 60_000;

/**
 * The start screen's order from the server's list (oldest first): the newest batch first, each batch in the
 * order the seller picked it, as this page shows them while adding. Without times, newest first.
 */
export function homeOrder<T extends { created_at?: string | null }>(images: T[]): T[] {
  const runs: T[][] = [];
  let last = NaN;
  for (const image of images) {
    const at = image.created_at ? Date.parse(image.created_at) : NaN;
    if (runs.length > 0 && at - last >= 0 && at - last <= SAME_BATCH_MS) runs[runs.length - 1].push(image);
    else runs.push([image]);
    last = at;
  }
  return runs.reverse().flat();
}

/**
 * The server's list decides which photos there are, the same on every device: newest first, with what this
 * browser knows about each kept. A photo from another device gets a key of its own; with a cutout it's ready, while
 * the server works on it it's followed, and otherwise it was kept whole, so no cutout is started from here.
 */
function mergeServer(known: Omit<StudioPhoto, "status">[] | StudioPhoto[], images: ServerPhoto[], keepStatus = false): StudioPhoto[] {
  const out: StudioPhoto[] = [];
  for (const image of homeOrder(images)) {
    const photo = known.find((p) => p.imageId === image.image_id);
    const cutout = image.version_revisions?.nobg;
    const sources = image.cutout_sources ? Object.keys(image.cutout_sources).map(Number) : undefined;
    const fit = photo && fits({ picture: photo.picture, cutoutRevision: photo.cutoutRevision ?? photo.heldCutout }, image.picture, sources);
    // Known before numbers were kept, and retaken at some time: what's here may be of the old picture, so it's fetched again
    if (photo && (fit === "no" || (fit === "unsure" && (image.picture || sources)))) {
      const now = { ...photo, ...retaken(image), ...extras(image) };
      startAfresh(photo, now.stamp);
      // Its background is taken off as before, by the server's work under way or asked for from here
      out.push((photo.stopped ? { ...now, heldCutout: cutout, status: "ready" } : { ...now, cutoutRevision: cutout, status: cutout ? "ready" : "waiting" }) as StudioPhoto);
      continue;
    }
    if (photo) {
      const seen = { ...photo, ...extras(image), picture: image.picture };
      const merged = photo.stopped ? { ...seen, heldCutout: cutout } : { ...seen, cutoutRevision: cutout ?? photo.cutoutRevision };
      const fromCache = merged.cutoutRevision || merged.stopped ? "ready" : "waiting";
      // A page keeps a photo's own state; one waiting here that got its cutout elsewhere is ready
      const kept = keepStatus && "status" in photo ? photo.status : fromCache;
      out.push({ ...merged, status: kept === "waiting" && merged.cutoutRevision ? "ready" : kept } as StudioPhoto);
      continue;
    }
    const base = { key: `s-${image.image_id}`, name: image.filename || "Photo", imageId: image.image_id, width: image.width, height: image.height, picture: image.picture, ...extras(image) };
    if (cutout) out.push({ ...base, status: "ready", cutoutRevision: cutout });
    else if (image.processing) out.push({ ...base, status: "waiting" });
    else out.push({ ...base, status: "ready", stopped: true });
  }
  // Deleted on another device, or its time ran out: its edits here go too
  for (const p of known) if (p.imageId && !images.some((i) => i.image_id === p.imageId)) forgetEdit(p.key);
  // The order this page showed is kept, also after a reload; photos new here (another device) come first
  const at = (p: StudioPhoto) => known.findIndex((k) => k.imageId === p.imageId);
  return [...out.filter((p) => at(p) < 0), ...out.filter((p) => at(p) >= 0).sort((a, b) => at(a) - at(b))];
}

const LIST = "studio.photos";
/** Longer than background removal takes, so a reloaded page waits for it instead of starting it twice. */
const REMOVAL_LIMIT_MS = 5 * 60_000;
/** While the server says it is working, it is trusted for longer. It has its own limit and reports failures. */
const WORKING_LIMIT_MS = 15 * 60_000;
const BUSY_RETRY_MS = 60_000;
export const UNREADABLE = "This file can't be opened. It may not be a photo.";

const POLL_MS = 3000;
export const MEMORY_NOTE = "Waiting for free memory on the computer. Closing other programs there helps.";
const WATCH_MS = 5000;
/** Failed checks in a row before saying that the server has stopped. */
const MAX_FAILED_POLLS = 10;
const MAX_ATTEMPTS = 3;
/** Waits before an upload's second and third try. */
const UPLOAD_WAITS_MS = [2000, 8000];
/** A look at the server's list on a connection too weak to answer. */
const LOOK_LIMIT_MS = 10_000;
/** One look at the server's list serves every photo tried again within this time. */
const LOOK_SHARED_MS = 10_000;
const LOOK_GATHER_MS = 300;

/** The connection or a busy server, rather than something wrong with the photo. */
const worthAnotherTry = (err: unknown): err is ApiError =>
  err instanceof ApiError && err.code !== "storage_full" && (err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500);

/** Photos whose upload was given up for lack of a connection. */
export const notUploaded = (photos: StudioPhoto[]) => photos.filter((p) => p.status === "failed" && !p.imageId && p.unreached);

/** Storage can be full or switched off. The app still works then, but forgets the edits on reload. */
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // See above
  }
}
/** This browser has photos from before, known at once: the server's list is still on its way. */
export const photosRemembered = () => { const saved = read(LIST); return Array.isArray(saved) && saved.length > 0; };

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");

/** The server lost the photo, for example because it restarted. */
class PhotoGoneError extends Error {}

type OnNote = (note: string | undefined, safe?: boolean) => void;

/**
 * Phones drop requests when the screen locks, but the server carries on. This waits for its result.
 * Returns undefined when the server isn't working on the photo, so it has to be asked again.
 */
async function waitForCutout(imageId: string, until: number, onNote: OnNote): Promise<number | undefined> {
  let failedPolls = 0;
  let working = false;
  // Checks at least once: a phone may have slept past the limit while the server finished
  do {
    let images: ServerPhoto[] | undefined;
    try {
      images = await listImages();
      failedPolls = 0;
    } catch {
      failedPolls += 1;
      // One failed check is normal when a phone wakes up
      if (failedPolls >= 2) onNote("Connection lost. Checking again…");
      if (failedPolls >= MAX_FAILED_POLLS) throw new Error("The server stopped responding. Your edits are kept.");
    }
    if (images) {
      const image = images.find((i) => i.image_id === imageId);
      if (!image) throw new PhotoGoneError();
      if (image.version_revisions?.nobg) return image.version_revisions.nobg;
      working = image.processing === true;
      onNote(memoryNote(image), isSafe(image));
      if (image.processing === false) {
        const { error } = image;
        if (error?.code === "low_memory" || error?.code === "overloaded") {
          if (Date.now() + BUSY_RETRY_MS >= until) throw new Error(error.message);
          onNote(error.message);
          await waitUntil(Date.now() + BUSY_RETRY_MS);
        } else if (error && error.code !== "interrupted") {
          throw new Error(error.message);
        }
        return undefined;
      }
    }
    await pause(POLL_MS);
  } while (Date.now() < (working ? until + WORKING_LIMIT_MS - REMOVAL_LIMIT_MS : until));
  throw new Error("This took too long. Your edits are kept.");
}

const memoryNote = (image: ServerPhoto) =>
  image.waiting_reason === "low_memory" ? MEMORY_NOTE : undefined;
const isSafe = (image: ServerPhoto) => image.processing === true && !image.waiting_reason;

async function findOnServer(imageId: string): Promise<ServerPhoto | undefined> {
  try {
    return (await listImages()).find((i) => i.image_id === imageId);
  } catch {
    return undefined; // The next request will show what is wrong
  }
}

/**
 * Asks for the cutout and watches the photo's state meanwhile. A phone can lose the answer without ever
 * hearing about it, and only the state tells whether the server is waiting for memory.
 * Returns undefined when the server stopped working without an answer.
 */
async function askForCutout(imageId: string, onNote: OnNote): Promise<number | undefined> {
  let answered = false;
  const request = removeBg(imageId, null, null)
    .then((result: ServerPhoto) => result.version_revisions?.nobg ?? 1)
    .finally(() => {
      answered = true;
    });
  const watch = async (): Promise<number | undefined> => {
    let started = false;
    const limit = Date.now() + WORKING_LIMIT_MS;
    while (Date.now() < limit) {
      await pause(WATCH_MS);
      if (answered) return request;
      const image = await findOnServer(imageId);
      if (answered) return request;
      if (!image) continue;
      if (image.processing) {
        started = true;
        onNote(memoryNote(image), isSafe(image));
      } else if (started || image.version_revisions?.nobg) {
        // Finished, but the answer may still be on its way
        await pause(POLL_MS);
        return answered ? request : image.version_revisions?.nobg;
      }
    }
    return undefined;
  };
  return Promise.race([request, watch()]);
}

async function makeCutout(imageId: string, startedAt: number, alreadyRunning: boolean, onNote: OnNote): Promise<number> {
  const until = startedAt + REMOVAL_LIMIT_MS;
  const known = await findOnServer(imageId);
  // Asking again while the server works, or after it finished, would do everything twice
  if (known?.version_revisions?.nobg) return known.version_revisions.nobg;
  let waiting = alreadyRunning || known?.processing === true;
  // The server can be interrupted more than once, but a photo that keeps stopping it must not go on forever
  for (let attempt = 0; attempt < MAX_ATTEMPTS; ) {
    if (waiting) {
      const revision = await waitForCutout(imageId, until, onNote);
      if (revision) return revision;
    }
    try {
      const revision = await askForCutout(imageId, onNote);
      if (revision) return revision;
      waiting = true;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.status === 503 && Date.now() < until) {
        // Busy, or short of memory: the server says which
        onNote(err.message);
        await waitUntil(Date.now() + (err.retryAfterMs ?? 10_000));
        onNote(undefined);
        waiting = false;
      } else if (err.status === 0 || err.status === 502 || err.status === 504) {
        attempt += 1;
        waiting = true;
      } else if (err.code === "already_processing") {
        waiting = true;
      } else if (err.status === 404) throw new PhotoGoneError();
      else if (err.status === 503) throw err;
      else if (err.status >= 500) throw new Error("The background couldn't be removed. Your photo is unchanged.");
      else throw err;
    }
  }
  throw new Error("The server keeps stopping while it works on this photo. Your edits are kept.");
}

/** How many photos have their background removed before this one. */
export const photosAhead = (photos: StudioPhoto[], { queued = 0, ahead }: StudioPhoto) =>
  ahead ?? photos.filter((p) => (p.status === "waiting" || p.status === "removing") && (p.queued ?? 0) < queued).length;

interface PhotosState {
  photos: StudioPhoto[];
  loaded: boolean;
  /** About adding photos, such as files that can't be used. */
  problem?: string;
  load: () => Promise<void>;
  /** Brings in what changed on other devices: their new photos, and those deleted there. */
  refresh: () => Promise<void>;
  /** Shows the photos at once and uploads them in the background. Returns their keys. */
  /** With cutout false, as for a collage's Layout, the photo is sent to the AI only once asked with retry. */
  /** group: Home's camera ("camera") or pick, drop and paste ("pick"): photos taken back to back go in one item. */
  add: (files: File[], options?: { cutout?: boolean; group?: "camera" | "pick" }) => string[];
  /** Uploads again every photo that couldn't be uploaded. */
  retryUploads: () => void;
  /** Photos picked before the page was reloaded or left, and not uploaded. */
  unfinished: Unfinished[];
  /** Adds those whose files this browser kept. */
  addUnfinished: () => void;
  forgetUnfinished: (keys: string[]) => void;
  /** The photo whose background was removed last, to announce it. */
  finished?: { key: string; at: number };
  /** Tries again after a failure, or removes the background after all. */
  retry: (key: string) => void;
  /** After a retake: the new photo, shown from the picked file, and its cutout followed if one was queued. */
  replaced: (key: string, file: File, answer: { width: number; height: number; cutout: "queued" | "none"; undoUntil: number; picture?: number }) => void;
  /** After Undo of a retake: the earlier photo, from the server, with its own cutout. */
  unreplaced: (key: string, answer: { width: number; height: number; cutoutRevision: number | null; picture?: number }) => void;
  /** Retaken on another device: its size, cutout and picture from the server; what fitted the old one goes. */
  retakenElsewhere: (key: string) => Promise<void>;
  /** The earlier photo is no longer kept on the server. */
  forgetUndo: (key: string) => void;
  /** A picked file that can't be opened as a picture. */
  unreadable: (key: string) => void;
  /** Keeps the background: stops waiting, or settles a failed photo. */
  keepBackground: (key: string) => void;
  markSaved: (key: string) => void;
  /** Deletes at once; Undo brings the photos back for a few seconds (`deleted`). */
  /** first: what must finish before the server is asked (the editor's last save); the photo leaves the list at once. */
  remove: (key: string, first?: Promise<unknown>) => Promise<void>;
  removeMany: (keys: string[], first?: Promise<unknown>) => Promise<void>;
  /** The photos deleted last, while Undo can still bring them back. */
  deleted?: {
    /** until: when the server stops keeping it (ms), as its delete answered. */
    photos: { photo: StudioPhoto; index: number; batch: number; until?: number }[];
    at: number;
    /** When the toast goes, unless it is held. */
    hideAt: number;
  };
  undoDelete: () => Promise<void>;
  /** The pointer on the toast or focus on Undo holds it; never past what the server keeps. */
  holdDeleted: (held: boolean) => void;
  /** The Undo time is over: what this browser kept of them goes too. */
  forgetDeleted: () => void;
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
        .map(({ key, name, imageId, width, height, cutoutRevision, startedAt, thumb, stopped, heldCutout, saved, addedAt, group, stamp, undoUntil, nameBefore, picture }) => ({
          key, name, imageId, width, height, cutoutRevision, startedAt, thumb, stopped, heldCutout, saved, addedAt, group, stamp, undoUntil, nameBefore, picture,
        })),
    );
  const find = (key: string) => get().photos.find((p) => p.key === key);
  // Loaded only when needed: the listings store reads this browser's storage as it starts
  const forgetListing = (key: string) => void import("../listing/listings").then(({ useListings }) => useListings.getState().forget(key));
  // Undo's time, kept here so it runs whichever screen shows: the toast's 10 s, and never past what the
  // server keeps (each photo's until, less a second for the request on the way)
  const held = { on: false, left: 0 };
  /** DELETE requests on their way, by photo key. */
  const sending = new Map<string, Promise<unknown>>();
  /** Deleted on the server, so Undo must ask it to restore. */
  const sent = new Set<string>();
  let deletedTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleDeleted = (): void => {
    clearTimeout(deletedTimer);
    const deleted = get().deleted;
    if (!deleted) {
      held.on = false;
      return;
    }
    const now = Date.now();
    const lost = deleted.photos.filter((d) => d.until !== undefined && d.until - UNDO_MARGIN_MS <= now);
    if (lost.length) {
      for (const { photo } of lost) {
        sent.delete(photo.key);
        forgetEdit(photo.key);
        forgetListing(photo.key);
      }
      const photos = deleted.photos.filter((d) => !lost.includes(d));
      set({ deleted: photos.length ? { ...deleted, photos } : undefined });
      return scheduleDeleted();
    }
    if (!held.on && deleted.hideAt <= now) return get().forgetDeleted();
    const next = Math.min(held.on ? Infinity : deleted.hideAt, ...deleted.photos.map((d) => (d.until === undefined ? Infinity : d.until - UNDO_MARGIN_MS)));
    if (Number.isFinite(next)) deletedTimer = setTimeout(scheduleDeleted, Math.max(0, next - now));
  };
  /** Deleted photos back where they were, among those added since. */
  const putBack = (items: { photo: StudioPhoto; index: number }[]) => {
    if (items.length === 0) return;
    // A refresh may already have listed a restored photo again, under a new key: the original replaces it
    const back = new Set(items.map((d) => d.photo.imageId).filter(Boolean));
    const photos = get().photos.filter((p) => !p.imageId || !back.has(p.imageId) || items.some((d) => d.photo.key === p.key));
    for (const { photo, index } of [...items].sort((a, b) => a.index - b.index)) {
      if (!photos.some((p) => p.key === photo.key)) photos.splice(Math.min(index, photos.length), 0, photo);
    }
    set({ photos });
    remember();
    // Deleted before it was uploaded, which stopped its upload
    for (const { photo } of items) if (photo.status === "uploading" && !photo.imageId) void upload(photo.key);
  };

  const finish = (key: string, cutoutRevision: number, image?: ServerPhoto) => {
    // The server's finish time, never later than now (its clock may differ from the phone's)
    const said = Date.parse(image?.progress?.finished_at ?? "");
    const finishedAt = Number.isNaN(said) ? Date.now() : Math.min(Date.now(), Math.max(said, find(key)?.addedAt ?? 0));
    const done = { startedAt: undefined, note: undefined, safe: undefined, ahead: undefined, stage: undefined, waitReason: undefined, finishedAt };
    if (find(key)?.stopped) {
      patch(key, { ...done, heldCutout: cutoutRevision });
    } else if (find(key)) {
      patch(key, { ...done, ...(image ? extras(image) : {}), status: "ready", cutoutRevision });
      set({ finished: { key, at: Date.now() } });
    }
  };
  const fail = (key: string, error: string) =>
    patch(key, { status: "failed", error, startedAt: undefined, note: undefined, safe: undefined, ahead: undefined, stage: undefined, waitReason: undefined });
  /** The server no longer has the photo, for example because it restarted. */
  const lost = (key: string) => {
    if (find(key)?.file) {
      // Without an id, trying again uploads the photo once more
      restartEdit(key);
      fail(key, "The server restarted before your photo was finished. Your edits are kept.");
      patch(key, { imageId: undefined, cutoutRevision: undefined });
    } else {
      fail(key, "The server no longer has this photo. Please add it again.");
    }
  };

  // ---- Servers with a queue: the photo is sent once and finished there, whatever the phone does ----

  /** undefined until the server has shown whether it has a queue. */
  let serverQueue: boolean | undefined;
  /** Photos in the server's queue, with how often they were sent. */
  const followed = new Map<string, number>();
  let failedChecks = 0;
  let checking: Promise<void> | undefined;

  const follow = (key: string, sent: number) => {
    followed.set(key, sent);
    checking ??= (async () => {
      try {
        while (followed.size > 0) {
          // Slower while the server is away, but never giving up: it keeps working without us
          await pause(failedChecks >= MAX_FAILED_POLLS ? 15_000 : POLL_MS);
          await checkQueue();
        }
      } finally {
        checking = undefined;
      }
    })();
  };

  /**
   * Retaken on another device while this page follows its cutout: the number never changes without the old picture's
   * file, cutout and size going too, or its hidden parts would land on the new one.
   */
  const noticePicture = (key: string, image: ServerPhoto) => {
    const photo = find(key);
    if (!photo?.imageId || image.picture === undefined || photo.picture === image.picture) return;
    if (photo.picture === undefined && !image.picture) return patch(key, { picture: image.picture });
    const now = retaken(image);
    startAfresh(photo, now.stamp);
    patch(key, now);
  };

  /** Shows what the server says about a photo it is working on. */
  const showWork = (key: string, image: ServerPhoto) => {
    const photo = find(key);
    if (!photo || photo.stopped) return;
    // The agreed steps when the server reports them; otherwise what the older fields say
    const step = image.progress?.stage;
    const running = step ? step === "finding" || step === "edges" : !image.waiting_reason;
    const changes: Partial<StudioPhoto> = {
      status: running ? "removing" : "waiting",
      note: undefined,
      waitReason: image.waiting_reason === "low_memory" ? "low_memory" : undefined,
      safe: true,
      ahead: running ? undefined : (image.progress?.queue_ahead ?? image.ahead ?? undefined),
      stage: step === "queued" || step === "finding" || step === "edges" ? step : undefined,
      ...extras(image),
    };
    if (running && (photo.status !== "removing" || !photo.startedAt)) {
      // The server's clock may differ from the phone's, so the clock never starts in the future
      const started = Date.parse(image.started_at ?? "");
      changes.startedAt = Number.isNaN(started) ? Date.now() : Math.min(Date.now(), started);
    }
    if (Object.entries(changes).some(([name, value]) => photo[name as keyof StudioPhoto] !== value)) patch(key, changes);
  };

  /** Sends the photo to the server's queue. Falls back to the older way on servers without one. */
  const send = async (key: string, sent: number) => {
    const imageId = find(key)?.imageId;
    if (!imageId) return;
    try {
      const image = await queueCutout(imageId);
      serverQueue = true;
      noticePicture(key, image);
      const cutout = image.version_revisions?.nobg;
      if (cutout && !image.processing) return finish(key, cutout, image);
      showWork(key, image);
      follow(key, sent);
    } catch (err) {
      if (err instanceof ApiError && serverQueue !== true && (err.status === 404 || err.status === 405)) {
        // An older server: a missing photo gives 404 there too, and the older way says so
        serverQueue = false;
        return queueRemoval(key);
      }
      if (err instanceof ApiError && err.status === 404) return lost(key);
      if (err instanceof ApiError && err.status > 0 && err.status < 500) return fail(key, err.message);
      // Lost on the way: the photo's state tells whether it arrived
      follow(key, sent);
    }
  };

  const checkQueue = async () => {
    let images: ServerPhoto[];
    try {
      images = await listImages();
      failedChecks = 0;
    } catch {
      failedChecks += 1;
      // One failed check is normal when a phone wakes up
      if (failedChecks >= 2) {
        for (const key of followed.keys()) {
          if (!find(key)?.stopped) patch(key, { note: "Connection lost. Checking again…" });
        }
      }
      return;
    }
    for (const [key, sent] of [...followed]) {
      const imageId = find(key)?.imageId;
      const image = imageId ? images.find((i) => i.image_id === imageId) : undefined;
      if (image) noticePicture(key, image);
      const photo = find(key);
      if (!photo?.imageId) {
        followed.delete(key);
      } else if (!image) {
        followed.delete(key);
        lost(key);
      } else if (image.processing) {
        showWork(key, image);
      } else {
        followed.delete(key);
        const cutout = image.version_revisions?.nobg;
        if (cutout) finish(key, cutout, image);
        else if (photo.stopped) patch(key, { startedAt: undefined, note: undefined, safe: undefined, ahead: undefined });
        else if (image.error) fail(key, image.error.message);
        else if (sent < MAX_ATTEMPTS) void send(key, sent + 1);
        else fail(key, "The background couldn't be removed. Your photo is unchanged.");
      }
    }
  };

  /** Removes the background, through the server's queue where there is one. */
  const startRemoval = (key: string) => {
    if (serverQueue === false) return queueRemoval(key);
    patch(key, { status: "waiting", error: undefined, stopped: false, note: undefined });
    void send(key, 1);
  };

  // ---- Older servers: one photo at a time from here, and the page has to stay open ----

  // The server runs one model at a time, so photos wait here in the order they were added
  let removals: Promise<unknown> = Promise.resolve();
  let lastPlace = 0;
  /** Photos the server is working on, including ones the person stopped waiting for. */
  const working = new Set<string>();
  const queueRemoval = (key: string) => {
    patch(key, { status: "waiting", queued: ++lastPlace, error: undefined, stopped: false });
    removals = removals.then(async () => {
      const photo = find(key);
      // Stopped, deleted, or already done through an earlier place in the line
      if (!photo?.imageId || photo.status !== "waiting") return;
      working.add(key);
      const running = photo.startedAt !== undefined && Date.now() - photo.startedAt < REMOVAL_LIMIT_MS;
      const startedAt = running ? photo.startedAt! : Date.now();
      patch(key, { status: "removing", startedAt, error: undefined });
      try {
        const cutoutRevision = await makeCutout(photo.imageId, startedAt, running, (note, safe = false) => {
          const now = find(key);
          if (now && (now.note !== note || (now.safe ?? false) !== safe)) patch(key, { note, safe });
        });
        finish(key, cutoutRevision);
      } catch (err) {
        if (find(key)?.stopped) {
          patch(key, { startedAt: undefined });
        } else if (!(err instanceof PhotoGoneError)) {
          patch(key, { status: "failed", error: messageOf(err), startedAt: undefined });
        } else {
          lost(key);
        }
      } finally {
        working.delete(key);
        if (find(key)?.note || find(key)?.safe) patch(key, { note: undefined, safe: undefined });
      }
    });
  };

  let look: { at: number; images: Promise<ServerPhoto[]> } | undefined;
  const newLook = (): Promise<ServerPhoto[]> => {
    const mine = { at: Date.now(), images: listImages() };
    look = mine;
    // A failed look isn't shared
    mine.images.catch(() => look === mine && (look = undefined));
    return mine.images;
  };
  const sharedLook = () => (look && Date.now() - look.at < LOOK_SHARED_MS ? look.images : newLook());
  /** Starts a moment later, so it's after every try it answers for: photos that get there together share it. */
  let coming: Promise<ServerPhoto[]> | undefined;
  const freshLook = () =>
    (coming ??= new Promise((r) => setTimeout(r, LOOK_GATHER_MS)).then(() => {
      coming = undefined;
      return newLook();
    }));
  /**
   * The photo an earlier try did bring to the server, although its answer never came. One that came since the shared
   * look is missed, and sent again: the server knows its id, so that makes no second copy. After the last try nothing
   * is sent again, so then the look is a fresh one.
   */
  const lookForArrived = async (key: string, last = false): Promise<ServerPhoto | undefined> => {
    const images = await Promise.race([(last ? freshLook() : sharedLook()).catch(() => []), new Promise<ServerPhoto[]>((r) => setTimeout(r, LOOK_LIMIT_MS, []))]);
    return findArrived(images, idFor(key));
  };

  /** Uploads one file, trying again after a lost connection. undefined: the photo was deleted meanwhile. */
  const sendFile = async (key: string, file: File, options: Parameters<typeof uploadFiles>[1]) => {
    // Tried before, perhaps by the page before a reload: it may have arrived since
    const triedBefore = pendingList().find((p) => p.key === key)?.began !== undefined;
    beganPending(key);
    let conflicts = 0;
    for (let attempt = 0; ; attempt++) {
      if (useConnection.getState().down) {
        // Without a connection a try can only fail, so none is spent
        patch(key, { note: "Waiting for a connection…" });
        await whenBack();
      }
      if (!find(key)) return undefined;
      if (attempt > 0 || triedBefore) {
        const image = await lookForArrived(key);
        if (image) return { images: [image] };
      }
      patch(key, { note: undefined, sent: 0, size: file.size });
      try {
        return await uploadFiles([file], { ...options, clientId: idFor(key) });
      } catch (err) {
        // The id belongs to a different file: sent again under a new one, at once
        if (err instanceof ApiError && err.code === "key_conflict" && conflicts++ === 0) {
          newIdFor(key);
          continue;
        }
        // The item it was to join is gone: on its own instead
        if (err instanceof ApiError && err.code === "not_found" && options?.itemId) {
          options = { ...options, itemId: undefined };
          continue;
        }
        if (!worthAnotherTry(err)) throw err;
        if (attempt >= UPLOAD_WAITS_MS.length) {
          const image = await lookForArrived(key, true);
          if (image) return { images: [image] };
          throw err;
        }
        patch(key, { note: "Upload interrupted. Trying again…" });
        await pause(Math.max(UPLOAD_WAITS_MS[attempt], err.retryAfterMs ?? 0));
      }
    }
  };

  /** A photo's server id once it's sent; "gone" if it failed or was deleted. Its followers show "Adding…". */
  const arrival = async (key: string, follower: string): Promise<string | "gone"> => {
    const state = () => {
      const p = find(key);
      return !p || p.status === "failed" ? "gone" : p.imageId;
    };
    if (!state()) patch(follower, { note: "Adding…" });
    const found = state() ?? (await new Promise<string>((done) => {
      const stop = usePhotos.subscribe(() => {
        const s = state();
        if (s) {
          stop();
          done(s);
        }
      });
    }));
    if (find(follower)?.note === "Adding…") patch(follower, { note: undefined });
    return found;
  };
  const listItems = async () => ((await (await fetch("/api/items")).json()) as { items?: Item[] }).items;

  const uploadAll = async (keys: string[]) => {
    for (const key of keys) await upload(key);
  };
  /** Photos being uploaded, so two taps don't send one twice. */
  const uploading = new Set<string>();
  const upload = async (key: string) => {
    const file = find(key)?.file;
    if (!file || uploading.has(key)) return;
    uploading.add(key);
    patch(key, { status: "uploading", error: undefined, unreached: undefined, sent: 0, size: file.size });
    try {
      const wanted = !keepWhole.has(key);
      // Real bytes, a few times a second at most
      let shown = 0;
      const onProgress = (sent: number, size: number) => {
        if (Date.now() - shown < 250 && sent < size) return;
        shown = Date.now();
        patch(key, { sent, size });
      };
      const itemId = await itemIdFor(key, arrival, listItems);
      if (!find(key)) return;
      const answer: Awaited<ReturnType<typeof uploadFiles>> | undefined = await sendFile(key, file, { removeBackground: wanted && serverQueue !== false, onProgress, itemId });
      if (!answer) return;
      const { images, problem } = answer;
      donePending(key);
      if (images.length === 0) {
        // Unusable file: nothing to edit, so it leaves the list and the start screen explains why
        set({ photos: get().photos.filter((p) => p.key !== key), problem });
        return;
      }
      if (!find(key)) return void deleteImage(images[0].image_id).catch(() => undefined);
      const image: ServerPhoto = images[0];
      // It had arrived before, and the server's list has shown it since: one tile is enough
      if (get().photos.some((p) => p.key !== key && p.imageId === image.image_id)) return set({ photos: get().photos.filter((p) => p.key !== key) });
      patch(key, { imageId: image.image_id, width: image.width, height: image.height, sent: undefined, size: undefined, picture: image.picture, ...extras(image) });
      if (!wanted) {
        keepWhole.delete(key);
        patch(key, { status: "ready", stopped: true });
      } else if (image.processing) {
        // Already in the server's queue
        serverQueue = true;
        showWork(key, image);
        follow(key, 1);
      } else {
        startRemoval(key);
      }
    } catch (err) {
      const unreached = worthAnotherTry(err);
      // Refused for good: after a reload it would only be refused again
      if (!unreached) donePending(key);
      patch(key, { status: "failed", error: unreached ? "Couldn't upload this photo. Check your connection." : messageOf(err), unreached, note: undefined, sent: undefined, size: undefined });
    } finally {
      uploading.delete(key);
    }
  };

  /** A photo that failed while the phone was away may have been finished by the server since. */
  const recheckFailed = async () => {
    for (const { key, imageId, status } of get().photos) {
      if (status !== "failed" || !imageId) continue;
      const image = await findOnServer(imageId);
      if ((image?.version_revisions?.nobg || image?.processing) && find(key)?.status === "failed") startRemoval(key);
    }
  };
  onWake(() => void recheckFailed());
  let loadProblem: string | undefined;
  // The list that couldn't be read, or is out of date, comes in by itself
  onBack(() => {
    if (loadProblem !== undefined && get().problem === loadProblem) set({ problem: undefined });
    loadProblem = undefined;
    void get().refresh();
  });

  /** Photos uploaded without asking for a cutout. */
  const keepWhole = new Set<string>();

  let loading: Promise<void> | undefined;
  return {
    photos: [],
    unfinished: [],
    loaded: false,

    load: () =>
      (loading ??= (async () => {
        const saved = read(LIST);
        const known = (Array.isArray(saved) ? saved : []) as Omit<StudioPhoto, "status">[];
        let images: ServerPhoto[] | undefined;
        try {
          images = await listImages();
        } catch (err) {
          loadProblem = messageOf(err);
          set({ problem: loadProblem });
        }
        // Uploaded before the page was left, although it never heard so: the photo keeps its key, and so its edits
        for (const p of images ? pendingList() : []) {
          if (p.began === undefined || get().photos.some((x) => x.key === p.key)) continue;
          const image = findArrived(images!, idFor(p.key));
          if (!image) continue;
          // Listed already when an earlier page took it from the server's list
          if (!known.some((k) => k.imageId === image.image_id)) known.unshift({ key: p.key, name: p.name, imageId: image.image_id, addedAt: p.addedAt, group: p.group, stopped: p.whole });
          donePending(p.key);
        }
        const gone = images ? known.filter((p) => p.imageId && !images.some((i) => i.image_id === p.imageId)).length : 0;
        if (gone > 0) set({ problem: `${gone === 1 ? "1 photo is" : `${gone} photos are`} no longer here: deleted on another device, or kept past their 7 days.` });
        // Offline: this browser's own list, until the server answers
        const photos = images ? mergeServer(known, images) : known.map((p): StudioPhoto => ({ ...p, status: p.cutoutRevision || p.stopped ? "ready" : "waiting" }));
        for (const p of photos) if (p.imageId) setOriginalStamp(p.imageId, p.stamp);
        // Photos may have been added while the list was loading: those are here already, not twice
        const added = get().photos;
        const listed = photos.filter((p) => !added.some((a) => a.imageId && a.imageId === p.imageId));
        set({ photos: [...added, ...listed], loaded: true });
        remember();
        for (const photo of listed) if (photo.status === "waiting") startRemoval(photo.key);
        sendUnsent(listed);
        // Reading the kept files must not hold up the photos
        void unfinished().then((left) => set({ unfinished: left }), () => undefined);
      })()),

    refresh: async () => {
      if (!get().loaded) return;
      let images: ServerPhoto[];
      try {
        images = await listImages();
      } catch {
        return; // Offline: what's here stays
      }
      const now = get().photos;
      // Photos still being added here aren't on the server's list yet; nor is anything this page works on
      const busy = now.filter((p) => !p.imageId || p.status === "uploading" || p.status === "removing" || followed.has(p.key));
      // An upload can be on the server before its id is here: wait for the next look rather than add it twice
      if (busy.some((p) => !p.imageId)) return;
      // The server's own copies of busy photos aren't new photos. Nor are deleted ones still on its list: their
      // delete waits for the editor's last save, and Undo may yet bring them back under their own key
      const undoable = new Set((get().deleted?.photos ?? []).map((d) => d.photo.imageId));
      const mine = images.filter((image) => !busy.some((p) => p.imageId === image.image_id) && !undoable.has(image.image_id));
      const merged = mergeServer(now.filter((p) => !busy.includes(p)), mine, true);
      const fresh = merged.filter((p) => !now.some((x) => x.key === p.key));
      // Retaken on another device: the same photo, another picture
      const changed = merged.filter((p) => p.stamp !== now.find((x) => x.key === p.key)?.stamp && !fresh.includes(p));
      const next = [...busy, ...merged.filter((p) => !busy.some((b) => b.key === p.key))];
      if (next.length === now.length && fresh.length === 0 && changed.length === 0) return;
      set({ photos: next });
      remember();
      for (const photo of [...fresh, ...changed]) if (photo.status === "waiting") startRemoval(photo.key);
    },

    add: (files, { cutout = true, group: grouping } = {}) => {
      const addedAt = Date.now();
      const group = files.length > 1 ? `g-${addedAt}` : undefined;
      const added = files.map(
        (file): StudioPhoto => ({ key: randomId(), name: file.name, file, status: "uploading", addedAt, group }),
      );
      if (!cutout) for (const { key } of added) keepWhole.add(key);
      if (grouping) planGroups(added.map(({ key, name, file }) => ({ key, name, file: file! })), grouping);
      set({ photos: [...added, ...get().photos], problem: undefined });
      void keepPending(added.map(({ key, name, file }) => ({ key, name, addedAt, group, whole: !cutout, file: file! })));
      void uploadAll(added.map((p) => p.key));
      return added.map((p) => p.key);
    },

    retryUploads: () => {
      look = undefined; // A new round: what arrived since the last one is found
      void uploadAll(notUploaded(get().photos).map((p) => p.key));
    },

    addUnfinished: () => {
      const again = get().unfinished.filter((p): p is Unfinished & { file: File } => p.file !== undefined);
      set({ unfinished: get().unfinished.filter((p) => !p.file) });
      const photos = again.map(({ key, name, file, addedAt, group }): StudioPhoto => ({ key, name, file, addedAt, group, status: "uploading" }));
      for (const { key, whole } of again) if (whole) keepWhole.add(key);
      set({ photos: [...photos, ...get().photos] });
      void keepPending(again.map(({ key, name, addedAt, group, whole, began, file }) => ({ key, name, addedAt, group, whole, began, file })));
      void uploadAll(again.map((p) => p.key));
    },

    forgetUnfinished: (keys) => {
      donePending(...keys);
      set({ unfinished: get().unfinished.filter((p) => !keys.includes(p.key)) });
    },

    retry: (key) => {
      const photo = find(key);
      if (!photo) return;
      if (!photo.imageId) {
        look = undefined;
        return void upload(key);
      }
      if (photo.heldCutout) {
        patch(key, { status: "ready", cutoutRevision: photo.heldCutout, heldCutout: undefined, stopped: false });
      } else if (working.has(key)) {
        patch(key, { status: "removing", stopped: false });
      } else if (followed.has(key)) {
        // Still in the server's queue, perhaps after Stop came too late. The next check shows where
        patch(key, { status: "waiting", stopped: false });
      } else {
        startRemoval(key);
      }
    },

    replaced: (key, file, { width, height, cutout, undoUntil, picture }) => {
      const photo = find(key);
      if (!photo?.imageId) return;
      const stamp = Date.now();
      setOriginalStamp(photo.imageId, stamp);
      patch(key, {
        file, name: file.name, nameBefore: photo.name, width, height, stamp, undoUntil, picture, cutoutRevision: undefined, heldCutout: undefined, thumb: undefined, error: undefined,
        stopped: cutout === "none", status: cutout === "queued" ? "waiting" : "ready", addedAt: stamp, finishedAt: undefined, guess: undefined,
      });
      // The server queued it already; asking again is harmless and starts the usual following
      if (cutout === "queued") startRemoval(key);
    },

    unreplaced: (key, { width, height, cutoutRevision, picture }) => {
      const photo = find(key);
      if (!photo?.imageId) return;
      const stamp = Date.now();
      setOriginalStamp(photo.imageId, stamp);
      patch(key, {
        file: undefined, name: photo.nameBefore ?? photo.name, nameBefore: undefined, width, height, stamp, undoUntil: undefined, picture, cutoutRevision: cutoutRevision ?? undefined, heldCutout: undefined, thumb: undefined,
        error: undefined, stopped: cutoutRevision === null, status: "ready", finishedAt: undefined,
      });
    },

    // Name and behaviour as in frontend/collage-retake-refresh (#176), which waits; plus the picture's number
    retakenElsewhere: async (key) => {
      const photo = find(key);
      if (!photo?.imageId) return;
      const image = ((await listImages().catch(() => [])) as ServerPhoto[]).find((i) => i.image_id === photo.imageId);
      const stamp = Date.now();
      startAfresh(photo, stamp);
      const cutout = image && !image.processing ? image.version_revisions?.nobg : undefined;
      patch(key, {
        ...(image?.width && image.height && { width: image.width, height: image.height }), stamp, file: undefined, thumb: undefined, heldCutout: undefined,
        cutoutRevision: cutout ?? undefined, status: cutout || photo.stopped ? "ready" : "waiting", finishedAt: undefined, guess: undefined,
        // Unknown when the list can't be read: the editor then asks, and never starts afresh in a loop
        picture: image?.picture, ...(image && { saved: undefined, undoUntil: undefined, nameBefore: undefined }),
      });
      if (!cutout && !photo.stopped) startRemoval(key);
    },

    forgetUndo: (key) => patch(key, { undoUntil: undefined }),

    keepBackground: (key) => {
      const imageId = find(key)?.imageId;
      patch(key, { status: "ready", stopped: true, error: undefined, note: undefined, safe: undefined, ahead: undefined });
      // A photo still waiting leaves the queue. One that already runs is finished and its cutout kept aside
      if (imageId && followed.has(key)) void stopCutout(imageId).catch(() => undefined);
    },
    markSaved: (key) => patch(key, { saved: true }),

    remove: (key, first) => get().removeMany([key], first),

    removeMany: async (keys, first) => {
      const all = get().photos;
      // Deletes inside the Undo time join the ones before: one toast, one Undo for all, the time starts again
      const before = get().deleted?.photos ?? [];
      const batch = before.reduce((n, d) => Math.max(n, d.batch), -1) + 1;
      const going = all.flatMap((photo, index) => (keys.includes(photo.key) ? [{ photo, index, batch }] : []));
      if (going.length === 0) return;
      for (const { photo } of going) followed.delete(photo.key);
      donePending(...going.filter((d) => !d.photo.imageId).map((d) => d.photo.key));
      const now = Date.now();
      set({ photos: all.filter((p) => !keys.includes(p.key)), deleted: { photos: [...before, ...going], at: now, hideAt: now + UNDO_MS } });
      remember();
      scheduleDeleted();
      await first?.catch(() => undefined);
      // The server keeps them for Undo; one it couldn't delete comes back at once
      const failed: typeof going = [];
      let problem: unknown;
      for (const item of going) {
        if (!item.photo.imageId) continue;
        // Undone before its turn (or before the editor's last save went): never deleted at all
        if (!get().deleted?.photos.some((d) => d.photo.key === item.photo.key)) continue;
        try {
          // Marked as deleted the moment the server answers, before anyone waiting on it goes on
          const request = deleteImage(item.photo.imageId).then((until) => {
            sent.add(item.photo.key);
            return until;
          });
          // An Undo meanwhile waits for this answer, so its restore comes after the delete
          sending.set(item.photo.key, request.catch(() => undefined));
          // An older server doesn't say: its 8 s, counted from before the request
          const until = (await request.finally(() => sending.delete(item.photo.key))) ?? now + SERVER_UNDO_MS;
          const deleted = get().deleted;
          if (deleted) set({ deleted: { ...deleted, photos: deleted.photos.map((d) => (d === item ? { ...d, until } : d)) } });
          scheduleDeleted();
        } catch (err) {
          failed.push(item);
          problem = err;
        }
      }
      if (failed.length) {
        putBack(failed);
        const deleted = get().deleted;
        if (deleted) set({ deleted: { ...deleted, photos: deleted.photos.filter((d) => !failed.some((f) => f.photo.key === d.photo.key)) } });
        set({ problem: messageOf(problem) });
      }
    },

    holdDeleted: (on) => {
      const deleted = get().deleted;
      if (!deleted || on === held.on) return;
      // Held, the time left stands still; let go, it runs on from where it was
      if (on) held.left = Math.max(0, deleted.hideAt - Date.now());
      else set({ deleted: { ...deleted, hideAt: Date.now() + held.left } });
      held.on = on;
      scheduleDeleted();
    },

    undoDelete: async () => {
      const deleted = get().deleted;
      if (!deleted) return;
      set({ deleted: undefined });
      scheduleDeleted();
      const back: typeof deleted.photos = [];
      let late = 0;
      for (const item of deleted.photos) {
        await sending.get(item.photo.key);
        // Never sent (Undo came first): nothing to ask the server
        if (!sent.delete(item.photo.key)) {
          back.push(item);
          continue;
        }
        try {
          if (item.photo.imageId) await restoreImage(item.photo.imageId);
          back.push(item);
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) back.push(item); // not deleted after all
          else late++;
        }
      }
      // The latest delete first, so each batch goes back into the list it was taken from
      for (const batch of [...new Set(back.map((d) => d.batch))].sort((a, b) => b - a)) putBack(back.filter((d) => d.batch === batch));
      for (const { photo } of deleted.photos.filter((d) => !back.includes(d))) {
        forgetEdit(photo.key);
        forgetRicher(photo.key);
        forgetListing(photo.key);
      }
      if (late) set({ problem: late === 1 ? "1 photo couldn't be restored: it's deleted for good." : `${late} photos couldn't be restored: they're deleted for good.` });
    },

    forgetDeleted: () => {
      const deleted = get().deleted;
      if (!deleted) return;
      set({ deleted: undefined });
      scheduleDeleted();
      for (const { photo } of deleted.photos) {
        sent.delete(photo.key);
        forgetEdit(photo.key);
        forgetRicher(photo.key);
        forgetListing(photo.key);
      }
    },

    setThumb: (key, thumb) => patch(key, { thumb }),
    clearProblem: () => set({ problem: undefined }),

    unreadable: (key) => {
      // Nothing to edit: the photo leaves the list, and the start screen says why with a way on
      const photo = find(key);
      if (photo?.imageId) void deleteImage(photo.imageId).catch(() => undefined);
      keepWhole.delete(key);
      set({ photos: get().photos.filter((p) => p.key !== key), problem: UNREADABLE });
      remember();
    },
  };
});
