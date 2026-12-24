import { onBack, useConnection } from "../lib/connection";
import { setSave, type SaveState } from "../studio/saves";
import { create } from "zustand";
import { readEditState, type EditState } from "../editor/editState";
import { ApiError, postJson, request } from "../lib/http";
import { readPictureState, type PictureState } from "./pictureState";
import { arrange, designOf, type Design } from "./build";
import { meetServer } from "./retaken";

/** Refused this many times in a row (another device saving all the while), the seller is told instead. */
const MEET_ROUNDS = 3;
export const KEPT_CHANGING = "This collage keeps changing on another device. Close it there and try again.";
export const RETAKEN_THERE = "A photo in this collage was retaken on another device. Open the collage again to use the new photo.";

/**
 * Brings a collage's photos up to date (each one's newest edit, a retaken one's new cutout) before a copy that met a
 * retake is stored: set by the app (CollageScreen), so the store itself stays free of the photo list.
 */
let photosUpToDate: ((collageKey: string, retakenImageIds: string[]) => Promise<unknown>) | undefined;
export const setPhotosUpToDate = (f: typeof photosUpToDate) => { photosUpToDate = f; };

export interface SavedCollage {
  key: string;
  /** Missing while its photos are still being added. */
  picture?: PictureState;
  /** The photos it is made from, until it is made. */
  pending?: string[];
  /** Small picture for the start screen. */
  thumb?: string;
  updatedAt: number;
  /** Its id on the server, once saved there (so another device, and the server's files, have it). */
  serverId?: string;
  /** The server's revision this browser's copy started from. */
  revision?: number;
  /** Changed here and not yet on the server. */
  unsent?: boolean;
  /** When the server's newer copy last replaced this one: an open collage starts again from it. */
  refreshed?: number;
  /**
   * The layers the last met copy had retaken (a refused save, or a refresh): an open screen, in this tab or another,
   * meets its older steps with the stored copy, these layers coming from it (openScreen.ts). Kept while they wait.
   */
  merged?: { at: number; retaken: string[] };
  /** By photo: the cutouts of pictures it no longer shows (retaken). Never put on a layer, whatever the list says. */
  stale?: Record<string, number[]>;
  /** Why the server refused it; kept here meanwhile, never sent again in a loop. */
  serverProblem?: string;
  /**
   * Refused every time (MEET_ROUNDS) while another device kept saving: its changes stay unsent here, nothing is sent
   * by itself until the seller changes something or taps Save, and the screen says this (KEPT_CHANGING, or
   * RETAKEN_THERE when a retake there was the reason).
   */
  keptChanging?: string;
  /** Photos taken out for good: sent with the next save so the server deletes its copies at once. */
  purge?: string[];
}

interface ServerCollage {
  id: string;
  revision: number;
  title?: string | null;
  updated_at?: string;
  state?: unknown;
}

const json = async <T,>(res: Response) => (await res.json()) as T;
const api = {
  create: async (state: PictureState) => json<ServerCollage>(await postJson("/api/collages", { state })),
  put: async (id: string, state: PictureState, base: number, purge?: string[]) =>
    json<ServerCollage>(await request(`/api/collages/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state, base_revision: base, ...(purge?.length ? { purge } : {}) }) })),
  get: async (id: string, signal?: AbortSignal) => json<ServerCollage>(await request(`/api/collages/${id}`, signal && { signal })),
  list: async () => (await json<{ collages: ServerCollage[] }>(await request("/api/collages"))).collages,
  remove: async (id: string) => void (await request(`/api/collages/${id}`, { method: "DELETE" })),
};
/** How taking a photo out of its collages went. */
export interface TakeOut {
  done: number;
  total: number;
  /** "offline": some didn't reach the server; "conflict": changed elsewhere meanwhile. */
  problem?: "offline" | "conflict";
}
const fileJob = (key: string) => `studio.collageFile.${key}`;
/** How soon after the last change a collage goes to the server. */
export const SYNC_MS = 1500;
const RETRY_MS = 10_000;
/** Tries after a failure wait longer each time, up to this; and never come closer together than RETRY_MS. */
const MAX_RETRY_MS = 5 * 60_000;
const RETRIES = 20;
const backoff = (n: number) => Math.min(RETRY_MS * 2 ** Math.max(0, n - 1), MAX_RETRY_MS);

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
  /** Sends a collage's changes to the server now (before an export reads it). Answers its server id. */
  sync: (key: string) => Promise<string | undefined>;
  /** Collages saved from another device or before storage was cleared, and newer copies of the ones here. */
  pull: () => Promise<void>;
  /**
   * The server's copy of this collage when it is newer than this browser's: changed on another device, or a photo
   * retaken there (its layers then hold the new photo, and are read for serial numbers before anything is saved).
   * Done before the collage opens. False when the server couldn't be asked.
   */
  /** `signal`: given up on (upToDate's time limit); a late answer then changes nothing. */
  refresh: (key: string, before?: (retaken: string[]) => Promise<void>, signal?: AbortSignal) => Promise<{ asked: boolean; retaken: string[] }>;
  /**
   * A photo was retaken: its layers lose what fitted the old pixels (the cutout, brush strokes and covers),
   * as the server does for its collages; frames and labels stay. The layers before are kept for Undo.
   */
  retake: (imageId: string, until: number) => { collages: string[]; coversDropped: number };
  /** Undo of a retake: the layers as they were. */
  undoRetake: (imageId: string) => void;
  /**
   * Takes a photo out of every collage here for good: the rest is laid out again (a collage left with one photo is
   * deleted), and the server deletes its copies and the collage's finished files at once. Called again, it carries
   * on with the collages that didn't reach the server.
   */
  takeOut: (imageId: string, sizeOf: (imageId: string) => { width: number; height: number } | undefined) => Promise<TakeOut>;
}

const retakeKey = (imageId: string) => `studio.retake.${imageId}`;
type Before = { until: number; layers: Record<string, Record<string, EditState>>; serials?: Record<string, Design["serials"]> };

/** The seller's collages. Kept in this browser until they are saved on the server. */
export const useCollages = create<CollagesState>((set, get) => {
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

  // ---- The server's copy: shortly after the last change, one request at a time per collage ----
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const sending = new Map<string, Promise<string | undefined>>();
  const attempts = new Map<string, number>();
  /** When each collage was last sent (ms). */
  const lastTry = new Map<string, number>();
  const later = (key: string, ms = SYNC_MS) => {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => void get().sync(key).catch(() => undefined), ms));
  };
  /**
   * What a met copy leaves for open screens (merged) and for cutouts arriving later (stale), from the copy it replaces.
   * A cutout the server's copy uses again is no longer stale: a retake undone there (Arshia's finding 3).
   */
  const metFields = (key: string, before: PictureState | undefined, met: { retaken: string[] }, server?: PictureState): Partial<SavedCollage> => {
    const now = get().collages.find((x) => x.key === key);
    const stale: Record<string, number[]> = { ...now?.stale };
    let changed = false;
    for (const l of server?.layers ?? []) {
      const revision = l.edit.source.cutoutRevision, list = stale[l.photo.imageId];
      if (revision === null || !list?.includes(revision)) continue;
      stale[l.photo.imageId] = list.filter((r) => r !== revision);
      changed = true;
    }
    for (const l of before?.layers ?? []) {
      const revision = l.edit.source.cutoutRevision;
      if (!met.retaken.includes(l.id) || revision === null) continue;
      stale[l.photo.imageId] = [...new Set([...(stale[l.photo.imageId] ?? []), revision])];
      changed = true;
    }
    return {
      ...(changed && { stale }),
      ...(met.retaken.length > 0 && { merged: { at: Date.now(), retaken: [...new Set([...(now?.merged?.retaken ?? []), ...met.retaken])] } }),
    };
  };
  /** A copy met after a refusal is stored: a retake's photos first, so nothing draws the old cutout meanwhile. */
  /**
   * Answers what was stored, to be sent next. A change made here meanwhile (during the PUT, the GET, or the photos'
   * update) is met with the server's copy too, as refresh() does with `latest`: never overwritten (Arshia's 1).
   */
  const storeMet = async (key: string, before: PictureState, met: { picture: PictureState; retaken: string[] }, server: PictureState, raw: unknown): Promise<PictureState> => {
    const imageIds = [...new Set(before.layers.filter((l) => met.retaken.includes(l.id)).map((l) => l.photo.imageId))];
    if (imageIds.length && photosUpToDate) await photosUpToDate(key, imageIds).catch(() => undefined);
    const latest = get().collages.find((x) => x.key === key)?.picture;
    const picture = latest && JSON.stringify(latest) !== JSON.stringify(before) ? meetServer(latest, raw, server, true).picture : met.picture;
    patch(key, { picture, thumb: undefined, ...metFields(key, before, met, server) });
    return picture;
  };
  const send = async (key: string): Promise<string | undefined> => {
    const c = get().collages.find((x) => x.key === key);
    const show = (state?: SaveState) => setSave(`collage:${key}`, state);
    if (!c?.picture || (!c.unsent && c.serverId)) {
      show();
      return c?.serverId;
    }
    if (c.serverProblem && !c.unsent) throw new ApiError(c.serverProblem, 422);
    // Kept here after a lasting refusal: sent again only when the seller acts (a change, Save), never by a timer
    let sent = JSON.stringify(c.picture);
    // Taken out for good: only what this request asks the server to delete is done once it goes through
    const purging = c.purge ?? [];
    lastTry.set(key, Date.now());
    if (!attempts.has(key)) show("saving");
    try {
      let saved: ServerCollage;
      if (!c.serverId) saved = await api.create(c.picture);
      else {
        // Refused (changed on another device meanwhile): reloaded and met, then sent again, a few times
        let base = c.picture, revision = c.revision ?? 0;
        for (let round = 0; ; round++) {
          try {
            saved = await api.put(c.serverId, base, revision, c.purge);
            break;
          } catch (err) {
            // picture_changed (#182): a layer is of a picture its photo no longer shows. The same as edit_conflict:
            // reloaded, its photos too, and met, so the old photo's hidden parts never go onto the new one
            const pictureChanged = err instanceof ApiError && err.code === "picture_changed";
            if (!(err instanceof ApiError && (err.code === "edit_conflict" || pictureChanged))) throw err;
            if (round + 1 >= MEET_ROUNDS) throw new ApiError(pictureChanged ? RETAKEN_THERE : KEPT_CHANGING, 409, { code: err.code });
            const there = await api.get(c.serverId);
            const server = readPictureState(there.state);
            revision = there.revision;
            if (!server) continue;
            if (pictureChanged && photosUpToDate) await photosUpToDate(key, []).catch(() => undefined);
            const met = meetServer(base, there.state, server, true);
            if (met.picture === base) {
              const fields = metFields(key, base, met, server);
              if (fields.stale) patch(key, fields);
              continue;
            }
            base = await storeMet(key, base, met, server, there.state);
            sent = JSON.stringify(base);
          }
        }
      }
      attempts.delete(key);
      show();
      const now = get().collages.find((x) => x.key === key);
      const left = (now?.purge ?? []).filter((id) => !purging.includes(id));
      const more = !!now && (JSON.stringify(now.picture) !== sent || left.length > 0);
      if (now) patch(key, { serverId: saved.id, revision: saved.revision, unsent: more, serverProblem: undefined, keptChanging: undefined, purge: left.length ? left : undefined });
      if (more) later(key);
      return saved.id;
    } catch (err) {
      // Never a final refusal: what was changed here (a part hidden here too) stays unsent, so no refresh replaces it
      if (err instanceof ApiError && (err.message === KEPT_CHANGING || err.message === RETAKEN_THERE)) {
        attempts.delete(key);
        patch(key, { keptChanging: err.message });
        show("unsaved");
        return c.serverId;
      }
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        // Refused for good (a photo gone, or out of range): what was changed here stays unsent, so no refresh replaces
        // it with the server's copy (a part hidden here would show again); nothing is sent by itself, only after the
        // seller changes something or taps Save, and the screen says why
        patch(key, { serverProblem: err.message });
        show();
        return c.serverId;
      }
      // Offline or restarting: tried again later, each time later, a limited number of times
      const n = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, n);
      show("unsaved");
      if (n <= RETRIES) later(key, backoff(n));
      throw err;
    }
  };
  // Sent when back online, and anything left unsent from an earlier visit (also collages from before the server kept them)
  const waiting = () => get().collages.filter((c) => c.picture && !c.serverProblem && !c.keptChanging && (c.unsent || !c.serverId));
  // Back: soon, but never sooner than RETRY_MS after the last try, nor past RETRIES. Any request that succeeds says
  // "back", so a save that fails while others succeed would otherwise be sent again at each of them (Akil: ~1,500)
  const soon = () => waiting().forEach((c) => {
    if ((attempts.get(c.key) ?? 0) > RETRIES) return;
    later(c.key, Math.max(0, (lastTry.get(c.key) ?? 0) + RETRY_MS - Date.now()));
  });
  // A real outage (the connection was marked down) isn't this save failing: back from it, the tries start again, so
  // changes are sent after any time away (Arshia's 4); the cap stays for a server that answers others but not this
  useConnection.subscribe((now, was) => { if (was.down && !now.down) attempts.clear(); });
  window.addEventListener("online", () => { attempts.clear(); soon(); });
  onBack(soon);
  setTimeout(() => waiting().forEach((c) => later(c.key, 0)), 0);
  return {
    collages: read(),
    full: false,
    start: (pending) => {
      const key = `c-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;
      change((list) => [{ key, pending, updatedAt: Date.now() }, ...list], key);
      return key;
    },
    update: (key, picture) => {
      patch(key, { picture, pending: undefined, updatedAt: Date.now(), unsent: true });
      later(key);
    },
    // The same picture again changes nothing: no write of every collage to storage
    setThumb: (key, thumb) => {
      if (get().collages.find((c) => c.key === key)?.thumb !== thumb) patch(key, { thumb });
    },
    remove: (key) => {
      const serverId = get().collages.find((c) => c.key === key)?.serverId;
      change((list) => list.filter((c) => c.key !== key));
      if (serverId) void api.remove(serverId).catch(() => undefined);
    },

    sync: async (key) => {
      clearTimeout(timers.get(key));
      timers.delete(key);
      while (sending.has(key)) await sending.get(key);
      const run = send(key);
      sending.set(key, run);
      try {
        return await run;
      } finally {
        sending.delete(key);
      }
    },

    pull: async () => {
      let server: ServerCollage[];
      try {
        server = await api.list();
      } catch {
        return; // Offline or an older server: this browser's collages are all there is
      }
      // Newer there: changed on another device, or one of its photos retaken there
      for (const s of server) {
        const here = get().collages.find((c) => c.serverId === s.id);
        if (here && s.revision > (here.revision ?? 0)) await get().refresh(here.key).catch(() => undefined);
      }
      const known = new Set(get().collages.map((c) => c.serverId).filter(Boolean));
      for (const s of server.filter((c) => !known.has(c.id))) {
        try {
          const full = await api.get(s.id);
          const picture = readPictureState(full.state);
          change((list) => (list.some((c) => c.serverId === s.id) ? list : [...list, { key: `c-${s.id}`, picture, serverId: s.id, revision: full.revision, updatedAt: Date.parse(full.updated_at ?? "") || Date.now() }]));
        } catch {
          // Saved by a newer app, or gone meanwhile: skipped
        }
      }
    },

    refresh: async (key, before, signal) => {
      const c = get().collages.find((x) => x.key === key);
      if (!c?.serverId) return { asked: true, retaken: [] };
      let there: ServerCollage;
      try {
        there = await api.get(c.serverId, signal);
      } catch {
        return { asked: false, retaken: [] };
      }
      if (signal?.aborted) return { asked: false, retaken: [] };
      const now = get().collages.find((x) => x.key === key);
      const server = readPictureState(there.state);
      if (!now || !server || there.revision <= (now.revision ?? 0)) return { asked: true, retaken: [] };
      // With changes here, the two copies meet layer by layer: what the server hides is kept (the Mac review's B)
      const met = meetServer(now.picture, there.state, server, !!now.unsent);
      const imageIds = [...new Set(met.picture.layers.filter((l) => met.retaken.includes(l.id)).map((l) => l.photo.imageId))];
      // Its photos are brought up to date first (a retaken one's new cutout), so nothing draws the old one meanwhile
      if (before) await before(imageIds).catch(() => undefined);
      if (signal?.aborted) return { asked: false, retaken: [] };
      const latest = get().collages.find((x) => x.key === key);
      if (!latest) return { asked: true, retaken: imageIds };
      const latestMet = latest.picture === now.picture ? met : meetServer(latest.picture, there.state, server, !!latest.unsent);
      const { picture, retaken } = latestMet;
      // Sent back with the layers marked for reading, so the next device doesn't need to work it out again
      // `refreshed`: an open collage starts again from this copy, never writing its older one back over it
      patch(key, { picture, revision: there.revision, thumb: undefined, unsent: !!latest.unsent || retaken.length > 0, updatedAt: Date.now(), refreshed: Date.now(), ...metFields(key, latest.picture, latestMet, server) });
      if (latest.unsent || retaken.length > 0) later(key, 0);
      return { asked: true, retaken: imageIds };
    },

    retake: (imageId, until) => {
      const before: Before = { until, layers: {}, serials: {} };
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
        // Read for serial numbers again, as the new photo it is. A collage from before that check has no list to add to
        const { serials } = designOf(c.picture);
        before.serials![c.key] = serials;
        const design = serials ? { ...designOf(c.picture), serials: { ...serials, ...Object.fromEntries(Object.keys(before.layers[c.key]).map((id) => [id, "wait" as const])) } } : c.picture.design;
        // Its old thumbnail shows the old photo
        return { ...c, picture: { ...c.picture, layers, design }, thumb: undefined, updatedAt: Date.now() };
      }));
      try {
        localStorage.setItem(retakeKey(imageId), JSON.stringify(before));
      } catch {
        // Storage full: Undo brings back the photo, and these layers keep the new one
      }
      return { collages: Object.keys(before.layers), coversDropped };
    },

    takeOut: async (imageId, sizeOf) => {
      const uses = (c: SavedCollage) => !!c.picture?.layers.some((l) => l.photo.imageId === imageId) || !!c.purge?.includes(imageId);
      const todo = get().collages.filter(uses).map((c) => c.key);
      let done = 0;
      let problem: TakeOut["problem"];
      for (const key of todo) {
        const c = get().collages.find((x) => x.key === key);
        if (!c?.picture) continue;
        // Its finished file has the photo: the server deletes it, and "ready" isn't said any more
        try {
          localStorage.removeItem(fileJob(key));
        } catch {
          // Nothing kept
        }
        const rest = c.picture.layers.filter((l) => l.photo.imageId !== imageId);
        if (rest.length < 2) {
          if (c.serverId) {
            try {
              await api.remove(c.serverId);
            } catch (err) {
              if (!(err instanceof ApiError && err.status === 404)) {
                problem ??= "offline";
                continue;
              }
            }
          }
          change((list) => list.filter((x) => x.key !== key));
          done++;
          continue;
        }
        if (rest.length < c.picture.layers.length) {
          const sizes = Object.fromEntries(rest.map((l) => [l.id, sizeOf(l.photo.imageId) ?? { width: 1000, height: 1000 }]));
          const picture = arrange({ ...c.picture, layers: rest }, sizes);
          patch(key, { picture, purge: [...new Set([...(c.purge ?? []), imageId])], unsent: true, thumb: undefined, updatedAt: Date.now() });
        } else if (!c.unsent || c.serverProblem) patch(key, { unsent: true, serverProblem: undefined });
        try {
          await get().sync(key);
        } catch {
          // Said below
        }
        const now = get().collages.find((x) => x.key === key);
        if (now && !now.purge?.length && !now.serverProblem) done++;
        else problem ??= now?.serverProblem && /another|conflict|changed/i.test(now.serverProblem) ? "conflict" : "offline";
      }
      return { done, total: todo.length, problem };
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
      const known = before.serials ?? {};
      change((list) => list.map((c) => {
        const layers = kept[c.key];
        if (!layers || !c.picture) return c;
        return { ...c, thumb: undefined, updatedAt: Date.now(), picture: {
          ...c.picture, layers: c.picture.layers.map((l) => (layers[l.id] ? { ...l, edit: readEditState(layers[l.id]) } : l)),
          ...(known[c.key] && { design: { ...designOf(c.picture), serials: known[c.key] } }),
        } };
      }));
    },
  };
});

/**
 * Said when a photo is deleted: collages keep their own copy of it (the server is asked to keep them), so the
 * photo isn't gone everywhere. Empty when no collage here uses it.
 */
export function keptInCollages(imageId: string | undefined): string {
  if (!imageId) return "";
  const n = useCollages.getState().collages.filter((c) => c.picture?.layers.some((l) => l.photo.imageId === imageId)).length;
  if (n === 0) return "";
  return n === 1 ? " The collage that uses it keeps its own copy." : ` The ${n} collages that use it keep their own copy.`;
}
