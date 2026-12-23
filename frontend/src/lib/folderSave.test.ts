import { describe, expect, it } from "vitest";
import { FolderError, newProgress, writeItems, type FolderHandle } from "./folderSave";

/** A folder in memory: path → contents. `failAfter` makes the nth write fail. */
function folder(files: Map<string, unknown>, opts: { failAfter?: number; failName?: string; gone?: boolean } = {}) {
  let writes = 0;
  const dir = (name: string, path: string): FolderHandle => ({
    kind: "directory",
    name,
    getDirectoryHandle: async (n, o) => {
      if (opts.gone) throw new DOMException("gone", "NotFoundError");
      const key = `${path}${n}/`;
      if (!o?.create && ![...files.keys()].some((k) => k.startsWith(key))) throw new DOMException("no", "NotFoundError");
      return dir(n, key);
    },
    getFileHandle: async (n, o) => {
      const key = path + n;
      if (!files.has(key) && !o?.create) throw new DOMException("no", "NotFoundError");
      return {
        createWritable: async () => ({
          write: async (data: Blob | string) => {
            if (opts.failAfter !== undefined && writes >= opts.failAfter) throw new DOMException("full", opts.failName ?? "QuotaExceededError");
            writes++;
            files.set(key, data);
          },
          close: async () => undefined,
          abort: async () => undefined,
        }),
      };
    },
    removeEntry: async (n: string) => {
      files.delete(path + n);
    },
    queryPermission: async () => "granted",
    requestPermission: async () => "granted",
  });
  return dir("eBay photos", "");
}

const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const items = [
  { folder: "01-dell-latitude-7490", files: [photo("01-dell-latitude-7490-ebay.jpg"), photo("02-dell-latitude-7490-ebay.jpg")], text: "Dell" },
  { folder: "02-headphones", files: [photo("01-headphones-ebay.jpg")] },
];

describe("saving into a folder", () => {
  it("writes one folder per item, with listing.txt", async () => {
    const files = new Map<string, unknown>();
    expect(await writeItems(folder(files), items, newProgress())).toEqual({ saved: 3, total: 3 });
    expect([...files.keys()]).toEqual([
      "01-dell-latitude-7490/01-dell-latitude-7490-ebay.jpg",
      "01-dell-latitude-7490/02-dell-latitude-7490-ebay.jpg",
      "01-dell-latitude-7490/listing.txt",
      "02-headphones/01-headphones-ebay.jpg",
    ]);
  });

  it("never overwrites or mixes: a second save gets its own -2 folders", async () => {
    const files = new Map<string, unknown>();
    await writeItems(folder(files), items, newProgress());
    await writeItems(folder(files), items, newProgress());
    expect(files.has("01-dell-latitude-7490-2/01-dell-latitude-7490-ebay.jpg")).toBe(true);
    expect(files.has("01-dell-latitude-7490-2/listing.txt")).toBe(true);
    expect([...files.keys()].filter((k) => k.startsWith("01-dell-latitude-7490/"))).toHaveLength(3);
    expect(files.size).toBe(8);
  });

  it("leaves no empty file when a write fails", async () => {
    const files = new Map<string, unknown>();
    await writeItems(folder(files, { failAfter: 0 }), items, newProgress()).catch(() => undefined);
    expect(files.size).toBe(0);
  });

  it("a partial save says how many, and Try again skips what was saved", async () => {
    const files = new Map<string, unknown>();
    const done = newProgress();
    const err = await writeItems(folder(files, { failAfter: 2 }), items, done).catch((e) => e);
    expect(err).toBeInstanceOf(FolderError);
    expect([err.problem, err.saved, err.total]).toEqual(["partial", 2, 3]);
    expect(await writeItems(folder(files), items, done)).toEqual({ saved: 3, total: 3 });
    // Nothing written twice
    expect([...files.keys()].some((k) => k.includes("-2."))).toBe(false);
    expect(files.size).toBe(4);
  });

  it("refused before anything is saved, and a folder that has gone", async () => {
    const refused = await writeItems(folder(new Map(), { failAfter: 0, failName: "NotAllowedError" }), items, newProgress()).catch((e) => e);
    expect(refused.problem).toBe("refused");
    const gone = await writeItems(folder(new Map(), { gone: true }), items, newProgress()).catch((e) => e);
    expect(gone.problem).toBe("gone");
  });
});

describe("photos past the marketplace's limit", () => {
  it("go into the item's extra folder", async () => {
    const files = new Map<string, unknown>();
    const item = { folder: "01-watch", files: [photo("01-watch-facebook.jpg")], extra: [photo("08-watch-facebook.jpg")] };
    expect(await writeItems(folder(files), [item], newProgress())).toEqual({ saved: 2, total: 2 });
    expect([...files.keys()]).toEqual(["01-watch/01-watch-facebook.jpg", "01-watch/extra/08-watch-facebook.jpg"]);
  });
});
