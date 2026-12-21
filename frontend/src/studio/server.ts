import type { EditState } from "../editor/editState";
import type { FileFormat } from "../editor/render";
import { postJson, request } from "../lib/http";
import type { ImageEntry } from "../lib/types";

/** A photo as the newer server describes it. Older servers leave out the optional fields. */
export interface ServerPhoto extends ImageEntry {
  width?: number;
  height?: number;
  /** True from the request until the result, also while it waits for memory or behind other photos. */
  processing?: boolean;
  waiting_reason?: string | null;
  error?: { code: string; message: string; retryable: boolean } | null;
}

/** The original, or one exact revision of it. Previews are at most 1600 px and save a phone's memory. */
export function photoUrl(imageId: string, options: { revision?: number | null; preview?: boolean } = {}): string {
  const params = new URLSearchParams();
  if (options.revision) params.set("revision", String(options.revision));
  if (options.preview) params.set("size", "preview");
  const query = params.toString();
  return `/api/images/${imageId}${query && `?${query}`}`;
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
}

export const getEdit = async (imageId: string): Promise<SavedEdit> => (await request(`/api/images/${imageId}/edit`)).json();

export async function putEdit(imageId: string, state: EditState, baseRevision: number): Promise<number> {
  const res = await request(`/api/images/${imageId}/edit`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, base_revision: baseRevision }),
  });
  return ((await res.json()) as { revision: number }).revision;
}

/** Draws the finished file on the server, for sizes this device can't draw. */
export async function renderOnServer(imageId: string, state: EditState, format: FileFormat): Promise<Blob> {
  return (await postJson(`/api/images/${imageId}/render`, { state, format, quality: 92 })).blob();
}
