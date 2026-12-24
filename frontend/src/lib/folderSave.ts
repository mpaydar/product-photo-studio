/**
 * Saving straight into a folder the seller picks once (Chrome and Edge on a computer): one folder per item,
 * no ZIP. The folder is remembered in this browser; Chrome may ask again, on the seller's own tap.
 */

interface WritableFile {
  write(data: Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}
interface FileHandle {
  createWritable(): Promise<WritableFile>;
}
export interface FolderHandle {
  readonly kind: "directory";
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  queryPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "readwrite" }): Promise<PermissionState>;
  removeEntry(name: string): Promise<void>;
}
type Picker = (options?: { id?: string; mode?: "readwrite"; startIn?: string }) => Promise<FolderHandle>;

const picker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

/** Only on a computer whose browser can write into a folder. */
export const canSaveToFolder = () => typeof window !== "undefined" && Boolean(picker()) && !window.matchMedia("(pointer: coarse)").matches;

// The folder is kept in IndexedDB: a folder handle can be stored there, not in localStorage
const DB = "photo-studio";
const STORE = "handles";
const KEY = "save-folder";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function savedFolder(): Promise<FolderHandle | undefined> {
  try {
    return (await store("readonly", (s) => s.get(KEY))) as FolderHandle | undefined;
  } catch {
    return undefined;
  }
}

export async function forgetFolder() {
  await store("readwrite", (s) => s.delete(KEY)).catch(() => undefined);
}

/** The computer's folder picker, opening in Documents (Save folder: Downloads). undefined when the seller cancels. */
export async function pickFolder(startIn: "documents" | "downloads" = "documents"): Promise<FolderHandle | undefined> {
  try {
    const folder = await picker()!({ id: "photo-studio", mode: "readwrite", startIn });
    await store("readwrite", (s) => s.put(folder, KEY)).catch(() => undefined);
    return folder;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return undefined;
    throw err;
  }
}

/** Asks Chrome only when it needs to, on this tap. */
export async function mayWrite(folder: FolderHandle): Promise<boolean> {
  if ((await folder.queryPermission({ mode: "readwrite" })) === "granted") return true;
  return (await folder.requestPermission({ mode: "readwrite" })) === "granted";
}

export type FolderProblem = "refused" | "gone" | "partial";

export class FolderError extends Error {
  readonly problem: FolderProblem;
  readonly saved: number;
  readonly total: number;
  constructor(problem: FolderProblem, saved = 0, total = 0) {
    super(problem);
    this.problem = problem;
    this.saved = saved;
    this.total = total;
  }
}

/** A name not used yet in the folder: "01-laptop-ebay.jpg", else "01-laptop-ebay-2.jpg". Never overwrites. */
async function freeName(dir: FolderHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 1; ; n++) {
    const tried = n === 1 ? name : `${base}-${n}${ext}`;
    try {
      await dir.getFileHandle(tried);
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotFoundError") return tried;
      throw err;
    }
  }
}

/** A folder name not used yet: "01-laptop", else "01-laptop-2". A new save never mixes with an earlier one. */
async function freeFolder(folder: FolderHandle, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const tried = n === 1 ? name : `${name}-${n}`;
    try {
      await folder.getDirectoryHandle(tried);
    } catch (err) {
      if (!(err instanceof DOMException)) throw err;
      if (err.name === "NotFoundError") return tried;
      // A file by that name: try the next name
      if (err.name !== "TypeMismatchError") throw err;
    }
  }
}

/** What one save has written so far, so Try again goes on in the same folders and skips what is there. */
export interface SaveProgress {
  files: Set<string>;
  /** The item's folder name → the one used in this save. */
  dirs: Map<string, string>;
}
export const newProgress = (): SaveProgress => ({ files: new Set(), dirs: new Map() });

export interface FolderItem {
  folder: string;
  files: File[];
  /** Into the item's "extra" folder. */
  extra?: File[];
  text?: string;
}

/**
 * Writes each item into its own folder. `done` holds what an earlier try already saved ("folder/file"), so
 * Try again skips it; it is filled as files are written.
 */
export async function writeItems(folder: FolderHandle, items: FolderItem[], done: SaveProgress, onSaved?: (saved: number, total: number) => void) {
  const total = items.reduce((n, item) => n + item.files.length + (item.extra?.length ?? 0), 0);
  let saved = 0;
  const count = () => {
    saved++;
    onSaved?.(saved, total);
  };
  try {
    for (const item of items) {
      let name = done.dirs.get(item.folder);
      if (!name) {
        name = await freeFolder(folder, item.folder);
        done.dirs.set(item.folder, name);
      }
      const dir = await folder.getDirectoryHandle(name, { create: true });
      const entries: { name: string; data: Blob | string; photo: boolean; extra?: boolean }[] = [
        ...item.files.map((f) => ({ name: f.name, data: f as Blob, photo: true })),
        ...(item.text ? [{ name: "listing.txt", data: item.text, photo: false }] : []),
        ...(item.extra ?? []).map((f) => ({ name: f.name, data: f as Blob, photo: true, extra: true })),
      ];
      let extraDir: FolderHandle | undefined;
      for (const entry of entries) {
        const key = `${item.folder}/${entry.extra ? "extra/" : ""}${entry.name}`;
        if (done.files.has(key)) {
          if (entry.photo) count();
          continue;
        }
        const into = entry.extra ? (extraDir ??= await dir.getDirectoryHandle("extra", { create: true })) : dir;
        const fileName = await freeName(into, entry.name);
        const handle = await into.getFileHandle(fileName, { create: true });
        try {
          const out = await handle.createWritable();
          try {
            await out.write(entry.data);
            await out.close();
          } catch (err) {
            await out.abort?.().catch(() => undefined);
            throw err;
          }
        } catch (err) {
          // Never an empty "01-…jpg" left behind for eBay's select-all to pick up
          await into.removeEntry(fileName).catch(() => undefined);
          throw err;
        }
        done.files.add(key);
        if (entry.photo) count();
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") throw new FolderError("gone");
    if (err instanceof DOMException && err.name === "NotAllowedError") throw new FolderError(saved ? "partial" : "refused", saved, total);
    throw new FolderError("partial", saved, total);
  }
  return { saved, total };
}
