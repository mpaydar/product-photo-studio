import { expect, it } from "vitest";
import { folderName, isFolder, photoCount, stackOf, suggestName, working } from "./folders";
import type { Item } from "./shots";

const item = (o: Partial<Item> = {}): Item => ({ id: "i", title: "", category: null, guess: null, revision: 1, photo_ids: ["a"], shots: {}, ...o });

it("a folder is a started item; a photo on its own isn't", () => {
  expect(isFolder(item())).toBe(false);
  expect(isFolder(item({ photo_ids: ["a", "b"] }))).toBe(true);
  expect(isFolder(item({ category: "laptop" }))).toBe(true);
  expect(isFolder(item({ title: "Dell Latitude 7490" }))).toBe(true);
});

it("names: the title, else the category, else Folder N", () => {
  expect(folderName(item({ title: " Dell Latitude 7490 " }), 0)).toBe("Dell Latitude 7490");
  expect(folderName(item({ category: "laptop" }), 0)).toBe("Laptop");
  expect(folderName(item({ category: "other" }), 2)).toBe("Folder 3");
  expect(suggestName([item(), item()])).toBe("Folder 3");
  expect(suggestName([], { category: "phone" })).toBe("Phone");
  expect(suggestName([], { title: "iPhone 13", category: "phone" })).toBe("iPhone 13");
});

it("the tile: count, stack of three, and the working dot", () => {
  expect(photoCount(1)).toBe("1 photo");
  expect(photoCount(8)).toBe("8 photos");
  expect(stackOf(item({ photo_ids: ["a", "b", "c", "d"] }))).toEqual(["a", "b", "c"]);
  expect(working(item({ cutouts: { done: 1, queued: 2, none: 0 } }))).toBe(true);
  expect(working(item({ cutouts: { done: 3, queued: 0, none: 0 } }))).toBe(false);
});

it("the toast names where the photos went", async () => {
  const { addedLine } = await import("./PutInFolder");
  expect(addedLine(3, "Dell Latitude 7490")).toBe("3 photos added to Dell Latitude 7490");
  expect(addedLine(1, "Laptop")).toBe("1 photo added to Laptop");
});
