import type { EdgeCheck } from "./edge";
import type { EditState } from "../editor/editState";
import type { FileFormat } from "../editor/render";
import { ApiError, postFormWithProgress, postJson, request } from "../lib/http";
import type { ImageEntry } from "../lib/types";

/** A photo as the newer server describes it. Older servers leave out the optional fields. */
export interface ServerPhoto extends ImageEntry {
  width?: number;
  height?: number;
  /** True from the request until the result, also while it waits for memory or behind other photos. */
  processing?: boolean;
  /** "queue" behind other photos, "low_memory" while short of memory, null once it runs. */
  waiting_reason?: string | null;
  /** Photos that come first. Servers with a queue only. */
  ahead?: number | null;
  /** Check the edges, for the cutout it names. Servers with the edge check only. */
  edge_check?: EdgeCheck | null;
  /** When the photo was sent. */
  created_at?: string | null;
  /** When the work began, while it runs. Servers with a queue only. */
  started_at?: string | null;
  error?: { code: string; message: string; retryable: boolean } | null;
  /** The cutout's real step, on servers that report steps. "working" is never sent. */
  progress?: { stage: "queued" | "finding" | "edges" | "done" | "failed"; queue_ahead?: number | null; started_at?: string | null; stage_started_at?: string | null; finished_at?: string | null } | null;
  /** The detector's first guess at the item, once per upload. */
  guess?: { label: string; category: string | null; score: number } | null;
  guess_state?: "pending" | "done" | "none";
  /** Which picture it shows: another number after a retake or its Undo. */
  picture?: number;
  /** The cutouts kept for that picture, by number. */
  cutout_sources?: Record<string, unknown> | null;
  /** Kept until then; measured from its last use. */
  expires_at?: string | null;
}

/** The original, or one exact revision of it. Previews are at most 1600 px and save a phone's memory. */
/** When each retaken photo's original last changed: its URL stays the same, so this tells the browser it's new. */
const stamps = new Map<string, number>();
export const setOriginalStamp = (imageId: string, stamp: number | undefined) => (stamp ? stamps.set(imageId, stamp) : stamps.delete(imageId));

export function photoUrl(imageId: string, options: { revision?: number | null; preview?: boolean; medium?: boolean; thumb?: boolean } = {}): string {
  const params = new URLSearchParams();
  if (options.revision) params.set("revision", String(options.revision));
  else if (stamps.has(imageId)) params.set("v", String(stamps.get(imageId)));
  // thumb: 320 px a side and medium: 640 px, for tiles; preview: 1600 px, for editing
  if (options.thumb) params.set("size", "thumb");
  else if (options.medium) params.set("size", "medium");
  else if (options.preview) params.set("size", "preview");
  const query = params.toString();
  return `/api/images/${imageId}${query && `?${query}`}`;
}

/** Whether this exact version of a photo is still kept. Throws when the server can't say. */
export async function hasRevision(imageId: string, revision: number): Promise<boolean> {
  try {
    await request(photoUrl(imageId, { revision, thumb: true }));
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return false;
    throw err;
  }
}

/** Puts the photo in the server's queue. Asking again is harmless. Older servers answer 404 or 405. */
export async function queueCutout(imageId: string): Promise<ServerPhoto> {
  return (await postJson(`/api/images/${imageId}/cutout`, {})).json();
}

/** Takes a waiting photo out of the queue. One that already runs is finished. */
export async function stopCutout(imageId: string): Promise<ServerPhoto> {
  return (await request(`/api/images/${imageId}/cutout`, { method: "DELETE" })).json();
}

export async function uploadBackground(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await request("/api/backgrounds", { method: "POST", body: form });
  return ((await res.json()) as { image_id: string }).image_id;
}

export interface SavedEdit {
  /** 0 when nothing has been saved. */
  revision: number;
  state: unknown;
  /** Which picture the photo shows (picture.ts). Missing on older servers. */
  picture?: number;
}

export const getEdit = async (imageId: string): Promise<SavedEdit> => (await request(`/api/images/${imageId}/edit`)).json();

/** The cutouts the server has for the picture a photo shows now. */
export async function presentCutouts(imageId: string): Promise<number[] | undefined> {
  const { cutout_sources } = (await (await request(`/api/images/${imageId}/status`)).json()) as ServerPhoto;
  return cutout_sources ? Object.keys(cutout_sources).map(Number) : undefined;
}

/** The same, with the cutout the photo shows now, if any. `coming`: the server is making it, or will. */
export async function presentPicture(imageId: string): Promise<{ cutouts?: number[]; cutout?: number; coming: boolean }> {
  const { cutout_sources, version_revisions, processing } = (await (await request(`/api/images/${imageId}/status`)).json()) as ServerPhoto;
  return { cutouts: cutout_sources ? Object.keys(cutout_sources).map(Number) : undefined, cutout: version_revisions?.nobg, coming: processing === true };
}

/** `picture`: the number of the picture the edit was made for. 409 "picture_changed" when the photo shows another now. */
export async function putEdit(imageId: string, state: EditState, baseRevision: number, picture?: number): Promise<number> {
  const res = await request(`/api/images/${imageId}/edit`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, base_revision: baseRevision, ...(picture !== undefined && { picture }) }),
  });
  return ((await res.json()) as { revision: number }).revision;
}

/** Draws the finished file on the server, for sizes this device can't draw. 409 "picture_changed" when `picture` is no longer the one shown. */
export async function renderOnServer(imageId: string, state: EditState, format: FileFormat, picture?: number): Promise<Blob> {
  return (await postJson(`/api/images/${imageId}/render`, { state, format, quality: 92, ...(picture !== undefined && { picture }) })).blob();
}

/** The server's answer to a retake: the look kept, and what it had to drop. */
export interface Replaced {
  edit: { revision: number; state: unknown };
  /** The new picture's number. */
  picture?: number;
  width: number;
  height: number;
  cutout: "queued" | "none";
  covers_dropped: number;
  /** Unix seconds: Undo works until then. */
  undo_until: number;
  collages: { id: string; covers_dropped: number }[];
}

/** Retake: the new photo becomes this photo's original, under the same id. */
export async function replacePhoto(imageId: string, file: File, baseRevision: number, onProgress: (sent: number, size: number) => void): Promise<Replaced> {
  const form = new FormData();
  form.append("file", file);
  form.append("base_revision", String(baseRevision));
  return (await postFormWithProgress(`/api/images/${imageId}/replace`, form, onProgress)) as Replaced;
}

/** Brings back the photo before the latest retake, with its edit. 410 once it is no longer kept. */
export async function undoReplace(imageId: string, baseRevision: number): Promise<{ edit: { revision: number; state: unknown }; picture?: number; width: number; height: number; collages: string[] }> {
  return (await postJson(`/api/images/${imageId}/replace/undo`, { base_revision: baseRevision })).json();
}
