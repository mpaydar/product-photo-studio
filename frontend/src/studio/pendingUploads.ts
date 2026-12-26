import type { Box } from "../camera/box";
import { dropFile, getFile, putFile } from "./keptFiles";

/**
 * Photos picked but not uploaded yet. Their names are noted at once, so after a reload none is missing without a
 * word; their files are kept beside them where the browser has room.
 */
export interface PendingUpload {
  /** Random, made when the file is picked. The server gets it too (client_id), to know a second try of the same file. */
  key: string;
  /** Sent as client_id instead of the key, when the server had another file under that. */
  id?: string;
  name: string;
  addedAt: number;
  group?: string;
  /** Added without asking for a cutout. */
  whole?: boolean;
  /** The camera's box: only what's inside is the item. */
  box?: Box;
  /** When its upload first began: only then can it be on the server already. */
  began?: number;
  /** The page that is uploading it. */
  tab?: string;
}
export type Unfinished = PendingUpload & { file?: File };

/** 128 random bits. Not crypto.randomUUID, which plain http doesn't have. */
export const randomId = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

const LIST = "studio.uploads";
const TAB = `studio-tab-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;
/** After a reload the old page's lock can outlive it for a moment. */
const LOCK_WAIT_MS = 1500;

export function pendingList(): PendingUpload[] {
  try {
    const list = JSON.parse(localStorage.getItem(LIST) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function write(list: PendingUpload[]) {
  try {
    if (list.length) localStorage.setItem(LIST, JSON.stringify(list));
    else localStorage.removeItem(LIST);
  } catch {
    // Storage is full or switched off: a reload forgets them, as before
  }
}

let locked = false;
/** Held while this page lives, so another tab doesn't offer its uploads again. Only on https and localhost. */
function lock() {
  if (locked) return;
  locked = true;
  void globalThis.navigator?.locks?.request(TAB, () => new Promise(() => {})).catch(() => undefined);
}
async function openTabs(): Promise<Set<string | undefined>> {
  const locks = await globalThis.navigator?.locks?.query().catch(() => undefined);
  return new Set(locks?.held?.map((l) => l.name));
}

/** Bytes of picked files kept at once: iPhones refuse or clear a browser's larger stores. */
export const KEEP_LIMIT = 300_000_000;
/** Kept now, by key: their sizes. */
const keptSizes = new Map<string, number>();
/** Not kept yet, in the order they upload. */
let toKeep: { key: string; file: File }[] = [];
let filling: Promise<void> | undefined;
/** Keeps the files that upload next, as many as the limit allows; goes on as uploads finish and make room. */
const fill = (): Promise<void> => (filling ??= keepNext().finally(() => (filling = undefined)));
async function keepNext() {
  const waiting = (key: string) => pendingList().some((p) => p.key === key);
  // One at a time: a phone has little memory for many large photos
  while (toKeep.length > 0) {
    const { key, file } = toKeep[0];
    const others = [...keptSizes].reduce((sum, [k, size]) => (k === key ? sum : sum + size), 0);
    if (waiting(key) && file.size <= KEEP_LIMIT && others + file.size > KEEP_LIMIT) return;
    toKeep.shift();
    if (!waiting(key) || file.size > KEEP_LIMIT) continue;
    keptSizes.set(key, file.size);
    try {
      await putFile(key, file);
      // Uploaded while it was being written
      if (!waiting(key)) {
        keptSizes.delete(key);
        await dropFile(key);
      }
    } catch {
      // No room for it: its name is still known
      keptSizes.delete(key);
    }
  }
}

export async function keepPending(entries: (Omit<PendingUpload, "tab"> & { file: File })[]): Promise<void> {
  lock();
  const keys = new Set(entries.map((e) => e.key));
  const ids = new Map(pendingList().map((p) => [p.key, p.id]));
  write([...pendingList().filter((p) => !keys.has(p.key)), ...entries.map(({ file: _, ...entry }) => ({ ...entry, id: ids.get(entry.key), tab: TAB }))]);
  toKeep = [...toKeep.filter((e) => !keys.has(e.key)), ...entries.map(({ key, file }) => ({ key, file }))];
  await fill();
}

export const beganPending = (key: string) => write(pendingList().map((p) => (p.key === key ? { ...p, began: p.began ?? Date.now() } : p)));

/** Also here, for a browser that keeps nothing. */
const newIds = new Map<string, string>();
/** The client_id this photo's upload is sent with. */
export const idFor = (key: string): string => newIds.get(key) ?? pendingList().find((p) => p.key === key)?.id ?? key;
/** Another client_id, after the server had a different file under the last one. */
export function newIdFor(key: string): string {
  const id = randomId();
  newIds.set(key, id);
  write(pendingList().map((p) => (p.key === key ? { ...p, id } : p)));
  return id;
}

/** Uploaded, deleted, or not wanted any more. */
export function donePending(...keys: string[]) {
  const list = pendingList();
  const gone = list.filter((p) => keys.includes(p.key));
  if (gone.length === 0) return;
  write(list.filter((p) => !keys.includes(p.key)));
  for (const { key } of gone) {
    keptSizes.delete(key);
    void dropFile(key).catch(() => undefined).then(fill);
  }
}

/** What earlier pages left unfinished, each with its file if the browser kept it. */
export async function unfinished(): Promise<Unfinished[]> {
  const theirs = () => pendingList().filter((p) => p.tab !== TAB);
  if (theirs().length === 0) return [];
  let open = await openTabs();
  if (theirs().some((p) => open.has(p.tab))) {
    await new Promise((r) => setTimeout(r, LOCK_WAIT_MS));
    open = await openTabs();
  }
  const left = await Promise.all(
    theirs().filter((p) => !open.has(p.tab)).map(async (p) => ({ ...p, file: await getFile(p.key).catch(() => undefined) })),
  );
  // Still in this browser, so they count
  for (const { key, file } of left) if (file) keptSizes.set(key, file.size);
  return left;
}

/**
 * The photo on the server's list that this upload made, when only its answer was lost. By the id it was sent with,
 * never by name: iPhones call every camera photo image.jpg, and a wrong match loses a photo without a word. A server
 * that doesn't list the ids finds none, and a photo twice is better than one lost.
 */
export const findArrived = <T extends { client_id?: string | null }>(images: T[], key: string): T | undefined => images.find((i) => i.client_id === key);
