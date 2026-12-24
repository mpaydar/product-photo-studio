import { describe, expect, it, vi } from "vitest";

// Save folder is Save all's own pipeline with one option: these modules aren't used by the grouping or the ZIP
vi.mock("../listing/listings", () => ({ getListing: vi.fn(), useListings: { getState: vi.fn() } }));
vi.mock("./SaveSheet", () => ({ makeFile: vi.fn() }));
vi.mock("./server", () => ({ getEdit: vi.fn() }));
vi.mock("./edits", () => ({ localEdit: vi.fn(), startState: vi.fn() }));
const zipped: { name: string }[][] = [];
vi.mock("../lib/zip", () => ({ makeZip: (entries: { name: string }[]) => (zipped.push(entries), new Uint8Array()) }));

const { groupItems, zipOf, folderSafe } = await import("./saveAllRun");
type Made = Parameters<typeof groupItems>[0][number];
const one = (n: number, name: string, look = "ebay"): Made[] =>
  Array.from({ length: n }, () => ({ file: new File(["x"], "a.jpg", { type: "image/jpeg" }), group: "folder", item: "", stem: "test-folder", label: name, look, format: "jpg" as const }));

describe("Save folder", () => {
  it("one folder named as the seller named it, photos numbered in the folder's order, the marketplace's limit kept", () => {
    const { items } = groupItems(one(9, "Test folder"), "facebook", false, "Test folder");
    expect(items).toHaveLength(1);
    expect(items[0].folder).toBe("Test folder");
    expect(items[0].files.map((f) => f.name)[0]).toBe("01-test-folder-ebay.jpg");
    expect([items[0].files.length, items[0].extra.length]).toEqual([7, 2]);
  });
  it("a name any computer takes", () => {
    expect(folderSafe('Dell 7490: 16/512 GB "mint"')).toBe("Dell 7490- 16-512 GB -mint-");
    expect(folderSafe(" ..")).toBe("Photos");
    expect(folderSafe("x".repeat(150))).toHaveLength(60);
  });
  it("the ZIP is named after the folder and holds the photos at its root", async () => {
    const result = groupItems(one(3, "Test folder"), "ebay", false, "Test folder");
    const zip = await zipOf(result, `${folderSafe("Test folder")}.zip`);
    expect(zip.name).toBe("Test folder.zip");
    expect(zipped.at(-1)!.map((e) => e.name)).toEqual(["01-test-folder-ebay.jpg", "02-test-folder-ebay.jpg", "03-test-folder-ebay.jpg"]);
  });
});

const { whereLine } = await import("../items/saveFolder");
describe("Save folder: where the files go, said before the tap", () => {
  const at = { phone: false, android: false, folders: false };
  it("by where it runs", () => {
    expect(whereLine("Dell 7490", { ...at, folders: true })).toBe("Saves a folder named Dell 7490 in a folder you pick in Downloads.");
    expect(whereLine("Dell 7490", { ...at, folders: true, picked: "eBay photos" })).toBe("Saves a folder named Dell 7490 in eBay photos.");
    expect(whereLine("Dell 7490", at)).toBe("Saves Dell 7490.zip to Downloads. Open it to get the folder.");
    expect(whereLine("Dell 7490", { ...at, phone: true })).toBe("Saves Dell 7490.zip to Files › Downloads. Tap it there to open the folder.");
    expect(whereLine("Dell 7490", { ...at, phone: true, android: true })).toBe("Saves Dell 7490.zip to Downloads.");
  });
});
