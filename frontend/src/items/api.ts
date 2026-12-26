import { appendBox, badBox, type Box } from "../camera/box";
import { shotArrived } from "../camera/native/shots";
import { ApiError, request } from "../lib/http";
import type { ImageEntry } from "../lib/types";
import type { Item } from "./shots";

/** Items step 1 (docs/items-api.md), behind the server's STUDIO_ITEMS=1. */

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const getItem = async (id: string): Promise<Item> => (await request(`/api/items/${id}`)).json();

type ItemChange = { title?: string; category?: string | null; photo_ids?: string[]; no_wear?: boolean };

/** An order asked for on an older copy, laid over the item as it is now: photos since gone are left out, new ones go last. */
export const orderOnto = (wanted: string[], now: string[]) => [...wanted.filter((id) => now.includes(id)), ...now.filter((id) => !wanted.includes(id))];

/**
 * The revision moves with the server's own work too (each photo's cleaning steps), so a conflict is most often not the
 * seller's: the item is read again and the same change sent once more on top of it.
 */
export async function patchItem(item: Item, change: ItemChange): Promise<Item> {
  const send = async (base: Item) =>
    (await request(`/api/items/${base.id}`, json("PATCH", { base_revision: base.revision, ...change, ...(change.photo_ids && { photo_ids: orderOnto(change.photo_ids, base.photo_ids) }) }))).json() as Promise<Item>;
  try {
    return await send(item);
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 409) throw err;
    return send(await getItem(item.id));
  }
}

/** Places a photo on a shot (null takes it off), or keeps its real background. */
export async function patchItemPhoto(itemId: string, photoId: string, change: { shot_id?: string | null; shot_index?: number | null; real_background?: boolean }): Promise<Item> {
  return (await request(`/api/items/${itemId}/photos/${photoId}`, json("PATCH", change))).json();
}

/** Deletes one photo of the item, with the server's undo time (ms). */
export async function deleteItemPhoto(itemId: string, photoId: string): Promise<{ item?: Item; until?: number }> {
  const answer = await (await request(`/api/items/${itemId}/photos/${photoId}?collages=keep`, { method: "DELETE" })).json();
  const until = Date.parse(answer.undo_until ?? "");
  return { item: answer.item, until: Number.isFinite(until) ? until : undefined };
}

export const restoreItemPhoto = async (itemId: string, photoId: string): Promise<Item> =>
  (await request(`/api/items/${itemId}/photos/${photoId}/restore`, { method: "POST" })).json();

/** One shot's photo, joining the item at the end; cut out unless it keeps its real background (a size shot, a screenshot). */
export async function uploadShot(itemId: string, file: File, shot: { id?: string; index?: number; keepBackground?: boolean; screenshot?: boolean; box?: Box }): Promise<ImageEntry> {
  const form = new FormData();
  form.append("files", file);
  form.append("item_id", itemId);
  // No shot: added under "Not placed yet"
  if (shot.id) form.append("shot_id", shot.id);
  if (shot.index !== undefined) form.append("shot_index", String(shot.index));
  // The server queues no cutout for either, and keeps the real background at once
  if (shot.screenshot) form.append("screenshot", "true");
  else if (shot.keepBackground) form.append("real_background", "true");
  else {
    form.append("remove_bg", "true");
    appendBox(form, shot.box);
  }
  const send = () => request("/api/upload", { method: "POST", body: form });
  const answer = await send().catch((err: unknown) => {
    if (!badBox(err)) throw err;
    form.delete("box");
    return send();
  });
  const data = (await answer.json()) as { images: ImageEntry[]; errors?: { message: string }[] };
  if (!data.images?.length) throw new Error(data.errors?.[0]?.message ?? "This photo couldn't be added.");
  void shotArrived(file.name, data.images[0].image_id);
  return data.images[0];
}

/** "No visible wear", kept on the server's item. */
export const setNoWear = (item: Item, on: boolean): Promise<Item> => patchItem(item, { no_wear: on });

/** What a move took from each item, so Undo can put it back (POST /api/items/{id}/photos/back). */
export type MovedFrom = unknown[];
export interface Moved {
  item: Item;
  from: MovedFrom;
}

/** Put photos in a folder: they leave the folder they were in (a photo is in one at a time). */
export async function moveToItem(target: Item, photoIds: string[]): Promise<Moved> {
  const res = await request(`/api/items/${target.id}/photos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ photo_ids: photoIds, base_revision: target.revision }),
  });
  return res.json();
}

/** A new folder of these photos. */
export async function newItemOf(title: string, photoIds: string[]): Promise<Moved> {
  const res = await request("/api/items", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, photo_ids: photoIds }),
  });
  return res.json();
}

/** Undo a move: refused (409) once anything changed since. */
export async function moveBack(moved: Moved): Promise<void> {
  await request(`/api/items/${moved.item.id}/photos/back`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: moved.from, base_revision: moved.item.revision }),
  });
}
