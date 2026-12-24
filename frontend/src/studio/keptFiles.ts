/** Picked photos kept in this browser until they are uploaded, so a reload doesn't lose them. */
const STORE = "files";
let opened: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("studio-uploads", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  opened.catch(() => (opened = undefined));
  return opened;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(STORE, mode);
  const request = work(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    // Only a finished transaction is really on the disk
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
  });
}

/** Rejects when the browser has no room, or keeps nothing (some private windows). */
export const putFile = async (key: string, file: File): Promise<void> => void (await run("readwrite", (s) => s.put(file, key)));

/** undefined when it wasn't kept, or can't be read any more. */
export async function getFile(key: string): Promise<File | undefined> {
  const file = (await run("readonly", (s) => s.get(key))) as File | undefined;
  if (!file) return undefined;
  await file.slice(0, 1).arrayBuffer();
  return file;
}

export const dropFile = (key: string): Promise<void> => run("readwrite", (s) => s.delete(key));
