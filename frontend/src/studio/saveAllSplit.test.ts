import { describe, expect, it, vi } from "vitest";

// The modules that need a browser aren't used by the grouping or the ZIP
vi.mock("../listing/listings", () => ({ getListing: vi.fn(), useListings: { getState: vi.fn() } }));
vi.mock("./SaveSheet", () => ({ makeFile: vi.fn() }));
vi.mock("./server", () => ({ getEdit: vi.fn() }));
vi.mock("./edits", () => ({ loadLocalEdit: vi.fn(), startState: vi.fn() }));
const zipped: { name: string }[][] = [];
vi.mock("../lib/zip", () => ({ makeZip: (entries: { name: string }[]) => (zipped.push(entries), new Uint8Array()) }));

const { groupItems, zipOf } = await import("./saveAllRun");
type Made = Parameters<typeof groupItems>[0][number];

/** n photos of one item (one listing draft), as Save all makes them. */
const photos = (n: number, stem = "dell-latitude-7490", look = "facebook"): Made[] =>
  Array.from({ length: n }, () => ({ file: new File(["x"], "a.jpg", { type: "image/jpeg" }), group: `item:${stem}`, item: stem, stem, label: "Dell Latitude 7490", look, format: "jpg" as const }));

describe("Save all: photos past the listing's limit go to extra", () => {
  it("Facebook: 10 photos of one item → 01–07, then 08–10 in extra", () => {
    const { items, files, extra } = groupItems(photos(10), "facebook", false);
    expect(items).toHaveLength(1);
    expect(items[0].files.map((f) => f.name)).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `0${n}-dell-latitude-7490-facebook.jpg`));
    expect(items[0].extra.map((f) => f.name)).toEqual(["08-dell-latitude-7490-facebook.jpg", "09-dell-latitude-7490-facebook.jpg", "10-dell-latitude-7490-facebook.jpg"]);
    expect(files).toHaveLength(7);
    expect(extra).toHaveLength(3);
  });

  it("eBay: 27 photos of one item → 24, then 25–27 in extra", () => {
    const { items } = groupItems(photos(27, "dell-latitude-7490", "ebay"), "ebay", false);
    expect(items[0].files).toHaveLength(24);
    expect(items[0].files.at(-1)!.name).toBe("24-dell-latitude-7490-ebay.jpg");
    expect(items[0].extra.map((f) => f.name)).toEqual(["25-dell-latitude-7490-ebay.jpg", "26-dell-latitude-7490-ebay.jpg", "27-dell-latitude-7490-ebay.jpg"]);
  });

  it("at the limit nothing goes to extra, and each item is counted on its own", () => {
    const { items } = groupItems([...photos(7), ...photos(9, "watch")], "facebook", false);
    expect(items.map((i) => [i.folder, i.files.length, i.extra.length])).toEqual([["01-dell-latitude-7490", 7, 0], ["02-watch", 7, 2]]);
  });

  it("the ZIP puts each item's rest in its own extra/ folder (and at the root's extra/ for one item)", async () => {
    zipped.length = 0;
    await zipOf({ ...groupItems([...photos(8), ...photos(2, "watch")], "facebook", false), leftOut: 0, checking: [], unchecked: [], covered: 0 });
    const names = zipped[0].map((e) => e.name);
    expect(names.filter((n) => n.startsWith("01-dell-latitude-7490/") && !n.includes("/extra/"))).toHaveLength(7);
    expect(names).toContain("01-dell-latitude-7490/extra/08-dell-latitude-7490-facebook.jpg");
    expect(names.filter((n) => n.startsWith("02-watch/"))).toEqual(["02-watch/01-watch-facebook.jpg", "02-watch/02-watch-facebook.jpg"]);

    zipped.length = 0;
    await zipOf({ ...groupItems(photos(9), "facebook", false), leftOut: 0, checking: [], unchecked: [], covered: 0 });
    expect(zipped[0].map((e) => e.name).filter((n) => n.startsWith("extra/"))).toEqual(["extra/08-dell-latitude-7490-facebook.jpg", "extra/09-dell-latitude-7490-facebook.jpg"]);
  });
});
