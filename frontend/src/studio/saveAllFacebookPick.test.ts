import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../items/shots";
import { facebookPick, listingOrder } from "../items/shots";
import { newProgress, writeItems, type FolderHandle } from "../lib/folderSave";
import { extraNote } from "./saveAll";

// The modules that need a browser aren't used by the grouping
vi.mock("../listing/listings", () => ({ getListing: vi.fn(), useListings: { getState: vi.fn() } }));
vi.mock("./SaveSheet", () => ({ makeFile: vi.fn() }));
vi.mock("./server", () => ({ getEdit: vi.fn() }));
vi.mock("./edits", () => ({ loadLocalEdit: vi.fn(), startState: vi.fn() }));

const { groupItems } = await import("./saveAllRun");
type Made = Parameters<typeof groupItems>[0][number];

// A localStorage for the seller's own choice
const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});

/** A laptop item of ten photos, p0…p9: p0 main, a few placed on shots, the rest loose. */
const ids = Array.from({ length: 10 }, (_, i) => `p${i}`);
const laptop = (over: Partial<Item> = {}): Item => ({
  id: "it1", title: "", category: "laptop", guess: null, photo_ids: ids, revision: 1,
  shots: {
    p0: { shot_id: "laptop.main-screen-on", shot_index: 0 },
    p8: { shot_id: "laptop.underside-label", shot_index: 0 },
    p9: { shot_id: "laptop.flaw", shot_index: 0 },
  },
  ...over,
});

/** Made files in the grid's order, named by their image id so the order can be read back. */
const made = (imageIds: string[], stem = "dell-latitude-7490"): Made[] =>
  imageIds.map((imageId) => ({ file: new File([imageId], `${imageId}.jpg`, { type: "image/jpeg" }), group: `item:${stem}`, item: stem, stem, label: "Dell Latitude 7490", look: "facebook", format: "jpg" as const, imageId }));

/** Which image each saved file came from. */
const from = async (files: File[]) => Promise.all(files.map((f) => f.text()));

describe("Save all for Facebook: the Items screen's 7", () => {
  it("uses facebookPick's 7 most useful, in listing order, when the seller chose nothing", async () => {
    const item = laptop();
    const { items } = groupItems(made(ids), "facebook", false, [item]);
    expect(items).toHaveLength(1);
    expect(await from(items[0].files)).toEqual(facebookPick(item, 7));
    // Not the grid's first 7: the underside and the wear close-up are in
    expect(await from(items[0].files)).toContain("p8");
    expect(await from(items[0].files)).not.toEqual(ids.slice(0, 7));
    expect(items[0].picked).toBe(true);
    // Numbered 01–07 in that order
    expect(items[0].files.map((f) => f.name)).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `0${n}-dell-latitude-7490-facebook.jpg`));
  });

  it("the rest of the item still go to extra, numbered on", async () => {
    const { items, files, extra } = groupItems(made(ids), "facebook", false, [laptop()]);
    const picked = await from(items[0].files);
    expect(await from(items[0].extra)).toEqual(listingOrder(laptop()).filter((id) => !picked.includes(id)));
    expect(items[0].extra.map((f) => f.name)).toEqual(["08-dell-latitude-7490-facebook.jpg", "09-dell-latitude-7490-facebook.jpg", "10-dell-latitude-7490-facebook.jpg"]);
    expect(files).toHaveLength(7);
    expect(extra).toHaveLength(3);
  });

  it("the seller's own choice wins", async () => {
    kept.set("studio.item.facebook.it1", JSON.stringify(["p5", "p1", "p2"]));
    const { items } = groupItems(made(ids), "facebook", false, [laptop()]);
    expect(await from(items[0].files)).toEqual(["p1", "p2", "p5"]);
    expect(items[0].extra).toHaveLength(7);
    expect(items[0].picked).toBeUndefined();
  });

  it("the seller's own arrangement wins: their first 7", async () => {
    const arranged = ["p9", "p3", "p1", "p0", "p2", "p4", "p5", "p6", "p7", "p8"];
    const { items } = groupItems(made(ids), "facebook", false, [laptop({ photo_ids: arranged, custom_order: true })]);
    expect(await from(items[0].files)).toEqual(arranged.slice(0, 7));
    expect(await from(items[0].extra)).toEqual(arranged.slice(7));
    expect(items[0].picked).toBeUndefined();
  });

  it("only the photos being saved count", async () => {
    const saving = ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"];
    const { items } = groupItems(made(saving), "facebook", false, [laptop()]);
    expect(items[0].files).toHaveLength(7);
    expect([...(await from(items[0].files)), ...(await from(items[0].extra))].sort()).toEqual(saving);
  });

  it("photos outside Items keep the grid's first 7", async () => {
    const loose = Array.from({ length: 9 }, (_, i) => `q${i}`);
    const { items } = groupItems(made(loose, "watch"), "facebook", false, [laptop()]);
    expect(await from(items[0].files)).toEqual(loose.slice(0, 7));
    expect(await from(items[0].extra)).toEqual(loose.slice(7));
    expect(items[0].picked).toBeUndefined();
    // And with no Items at all
    const none = groupItems(made(loose, "watch"), "facebook", false);
    expect(await from(none.items[0].files)).toEqual(loose.slice(0, 7));
  });

  it("an Item's photos share one folder; loose photos keep theirs", async () => {
    const { items } = groupItems([...made(ids.slice(0, 5)), ...made(["q0", "q1"], "watch"), ...made(ids.slice(5))], "facebook", false, [laptop()]);
    expect(items.map((i) => [i.folder, i.files.length, i.extra.length])).toEqual([["01-dell-latitude-7490", 7, 3], ["02-watch", 2, 0]]);
  });

  it("eBay is unchanged: the grid's order, 24", async () => {
    const shuffled = ["p8", "p1", "p0", "p9", "p2", "p3", "p4", "p5", "p6", "p7"];
    const { items } = groupItems(made(shuffled).map((m) => ({ ...m, look: "ebay" })), "ebay", false, [laptop()]);
    expect(await from(items[0].files)).toEqual(shuffled);
    expect(items[0].extra).toHaveLength(0);
  });

  it("Save to folder writes the 7 and puts the rest in extra/", async () => {
    const written = new Map<string, string>();
    const dir = (path: string): FolderHandle => ({
      kind: "directory", name: "Facebook photos",
      getDirectoryHandle: async (n, o) => {
        if (!o?.create && ![...written.keys()].some((k) => k.startsWith(`${path}${n}/`))) throw new DOMException("no", "NotFoundError");
        return dir(`${path}${n}/`);
      },
      getFileHandle: async (n, o) => {
        if (!written.has(path + n) && !o?.create) throw new DOMException("no", "NotFoundError");
        return { createWritable: async () => ({ write: async (d: Blob | string) => void written.set(path + n, typeof d === "string" ? d : await d.text()), close: async () => undefined }) };
      },
      removeEntry: async (n) => void written.delete(path + n),
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
    });
    const result = groupItems(made(ids), "facebook", false, [laptop()]);
    await writeItems(dir(""), result.items, newProgress());
    const top = [...written].filter(([k]) => !k.includes("/extra/")).map(([, v]) => v);
    const extras = [...written].filter(([k]) => k.includes("/extra/")).map(([k]) => k);
    expect(top).toEqual(facebookPick(laptop(), 7));
    expect(extras).toEqual(["01-dell-latitude-7490/extra/08-dell-latitude-7490-facebook.jpg", "01-dell-latitude-7490/extra/09-dell-latitude-7490-facebook.jpg", "01-dell-latitude-7490/extra/10-dell-latitude-7490-facebook.jpg"]);
  });
});

describe("the note after Save all", () => {
  const item = (extra: number, picked?: boolean) => ({ extra: Array.from({ length: extra }, () => 0), ...(picked && { picked }) });
  it("says the 7 most useful only when the pick was used", () => {
    expect(extraNote({ items: [item(3, true)] }, "facebook")).toBe("Facebook: the 7 most useful photos. The rest are in \u2018extra\u2019.");
    expect(extraNote({ items: [item(3)] }, "facebook")).toBe("Facebook: first 7 photos. The rest are in \u2018extra\u2019.");
    expect(extraNote({ items: [item(0, true)] }, "facebook")).toBeUndefined();
    expect(extraNote({ items: [item(3, true)] }, "ebay")).toBe("eBay: first 24 photos. The rest are in \u2018extra\u2019.");
  });
  it("comes from what was saved", () => {
    expect(extraNote(groupItems(made(ids), "facebook", false, [laptop()]), "facebook")).toContain("most useful");
    expect(extraNote(groupItems(made(ids), "facebook", false), "facebook")).toContain("first 7");
  });
});
