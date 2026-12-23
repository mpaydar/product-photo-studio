import { dropFile, getFile, putFile } from "./keptFiles";

/**
 * Photos picked but not uploaded yet. Their names are noted at once, so after a reload none is missing without a
 * word; their files are kept beside them where the browser has room.
 */
export interface PendingUpload {
  key: string;
  name: string;
  addedAt: number;
  group?: string;
  /** Added without asking for a cutout. */
  whole?: boolean;
  /** When its upload first began: only then can it be on the server already. */
  began?: number;
  /** The page that is uploading it. */
  tab?: string;
}
export type Unfinished = PendingUpload & { file?: File };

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

export async function keepPending(entries: (Omit<PendingUpload, "tab"> & { file: File })[]): Promise<void> {
  lock();
  const keys = new Set(entries.map((e) => e.key));
  write([...pendingList().filter((p) => !keys.has(p.key)), ...entries.map(({ file: _, ...entry }) => ({ ...entry, tab: TAB }))]);
  const waiting = (key: string) => pendingList().some((p) => p.key === key);
  // One at a time: a phone has little memory for many large photos
  for (const { key, file } of entries) {
    if (!waiting(key)) continue;
    try {
      await putFile(key, file);
      // Uploaded while it was being written
      if (!waiting(key)) await dropFile(key);
    } catch {
      // No room for it: its name is still known
    }
  }
}

export const beganPending = (key: string) => write(pendingList().map((p) => (p.key === key ? { ...p, began: p.began ?? Date.now() } : p)));

/** Uploaded, deleted, or not wanted any more. */
export function donePending(...keys: string[]) {
  const list = pendingList();
  const gone = list.filter((p) => keys.includes(p.key));
  if (gone.length === 0) return;
  write(list.filter((p) => !keys.includes(p.key)));
  for (const { key } of gone) void dropFile(key).catch(() => undefined);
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
  return Promise.all(
    theirs().filter((p) => !open.has(p.tab)).map(async (p) => ({ ...p, file: await getFile(p.key).catch(() => undefined) })),
  );
}

/** The server's clock may be a little behind this device's. */
const CLOCK_MS = 30_000;

/**
 * The photo on the server's list that an upload of this name made, when only its answer was lost. Without a time it
 * can't be told from an older photo with the same name, and a photo twice is better than one lost.
 */
export function findArrived<T extends { image_id: string; filename: string; created_at?: string | null }>(
  images: T[], name: string, began: number, known: ReadonlySet<string | undefined>,
): T | undefined {
  return images.find((i) => i.filename === name && !known.has(i.image_id) && Date.parse(i.created_at ?? "") >= began - CLOCK_MS);
}
