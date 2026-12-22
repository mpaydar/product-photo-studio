import { describe, expect, it } from "vitest";
import {
  findSameSku, groupPhotos, guessMethod, makeItem, mergeWithAbove, movePhotos, nameLabels, removePhotos, setSku, splitAt,
  type GroupPhoto, type Item,
} from "./grouping";
import { change, redo, startHistory, undo } from "../lib/history";

const names = (...list: string[]): GroupPhoto[] => list.map((name) => ({ id: name, name }));
const paths = (...list: string[]): GroupPhoto[] =>
  list.map((p) => ({ id: p, name: p.split("/").at(-1)!, relativePath: p }));
const ids = (items: Item[]) => items.map((i) => i.photoIds);

describe("nameLabels", () => {
  const labels = (...list: string[]) => [...nameLabels(names(...list)).values()];

  it("finds the name shared by numbered photos", () => {
    expect(labels("MUG-014_1.jpg", "MUG-014_2.jpg")).toEqual(["MUG-014", "MUG-014"]);
    expect(labels("blue shoe.png", "blue shoe (2).png")).toEqual(["blue shoe", "blue shoe"]);
    expect(labels("Air Max 90.jpg", "Air Max 90 (2).jpg")).toEqual(["Air Max 90", "Air Max 90"]);
  });

  it("keeps numbers that belong to the name", () => {
    expect(labels("Nike Air Max 90.jpg")).toEqual(["Nike Air Max 90"]);
    expect(labels("MUG-14.jpg", "MUG-15.jpg")).toEqual(["MUG-14", "MUG-15"]);
    expect(labels("MUG-1.jpg", "MUG-60.jpg")).toEqual(["MUG-1", "MUG-60"]);
  });

  it("ignores names given by cameras and apps", () => {
    expect(
      labels("IMG_1.jpg", "IMG_1234.jpg", "PXL_20261221_101500.jpg", "20261221_101500.jpg", "WhatsApp Image 2026-12-21 at 10.15.jpeg", "12.jpg"),
    ).toEqual([]);
    expect(labels("imgur-mug.jpg")).toEqual(["imgur-mug"]);
  });
});

describe("guessing how to group", () => {
  it("uses folders only when there is more than one", () => {
    expect(guessMethod(paths("a/IMG_1.jpg", "b/IMG_2.jpg"))).toBe("folder");
    expect(guessMethod(paths("a/IMG_1.jpg", "a/IMG_2.jpg"))).toBe("none");
  });

  it("uses file names when most photos share one", () => {
    expect(guessMethod(names("mug_1.jpg", "mug_2.jpg", "IMG_9.jpg"))).toBe("filename");
    expect(guessMethod(names("mug_1.jpg", "mug_2.jpg", "IMG_1.jpg", "IMG_2.jpg", "IMG_3.jpg"))).toBe("none");
    expect(guessMethod(names("MUG-014.jpg", "MUG-015.jpg"))).toBe("none");
  });

  it("uses time when there is a pause", () => {
    const at = (...seconds: number[]) => seconds.map((s, i) => ({ id: `${i}`, name: `IMG_${i}.jpg`, takenAt: s * 1000 }));
    expect(guessMethod(at(0, 10, 200))).toBe("time");
    expect(guessMethod(at(0, 10, 20))).toBe("none");
  });
});

describe("groupPhotos", () => {
  it("groups by folder in number order and keeps loose photos together", () => {
    const items = groupPhotos(paths("mugs/10.jpg", "mugs/2.jpg", "bags/1.jpg", "loose.jpg"), "folder");
    expect(ids(items)).toEqual([["bags/1.jpg"], ["mugs/2.jpg", "mugs/10.jpg"], ["loose.jpg"]]);
    expect(items.map((i) => i.sku)).toEqual(["bags", "mugs", ""]);
  });

  it("doesn't use generic folder names as SKUs", () => {
    const items = groupPhotos(paths("100APPLE/1.jpg", "New folder (2)/1.jpg", "MUG-014/1.jpg"), "folder");
    expect(items.map((i) => i.sku)).toEqual(["", "MUG-014", ""]);
  });

  it("keeps the order photos were added in when nothing fits", () => {
    expect(ids(groupPhotos(names("b.jpg", "a.jpg"), "none"))).toEqual([["b.jpg", "a.jpg"]]);
  });

  it("starts a new item after a pause of more than 60 seconds", () => {
    const photos = [
      { id: "c", name: "3.jpg", takenAt: 121_000 },
      { id: "a", name: "1.jpg", takenAt: 0 },
      { id: "b", name: "2.jpg", takenAt: 60_000 },
      { id: "x", name: "x.jpg" },
    ];
    expect(ids(groupPhotos(photos, "time"))).toEqual([["a", "b"], ["c"], ["x"]]);
  });

  it("never loses or repeats a photo", () => {
    const photos = paths("a/mug_1.jpg", "a/mug_2.jpg", "b/IMG_1.jpg", "loose.png");
    for (const method of ["folder", "filename", "time", "none"] as const) {
      expect(ids(groupPhotos(photos, method)).flat().sort()).toEqual(photos.map((p) => p.id).sort());
    }
    expect(groupPhotos([], "none")).toEqual([]);
  });
});

describe("editing groups", () => {
  const items: Item[] = [
    { id: "1", sku: "MUG", photoIds: ["a", "b", "c"] },
    { id: "2", sku: "", photoIds: ["d", "e"] },
  ];

  it("splits, merges, moves and removes", () => {
    const split = splitAt(items, "b");
    expect(ids(split)).toEqual([["a"], ["b", "c"], ["d", "e"]]);
    expect(split[0].sku).toBe("MUG");
    expect(split[1].sku).toBe("");
    expect(splitAt(items, "a")).toEqual(items);
    expect(ids(mergeWithAbove(items, "2"))).toEqual([["a", "b", "c", "d", "e"]]);
    expect(mergeWithAbove(items, "1")).toBe(items);
    expect(ids(movePhotos(items, ["e", "d"], "1"))).toEqual([["a", "b", "c", "d", "e"]]);
    expect(movePhotos(items, ["a"], "1")).toBe(items);
    expect(ids(makeItem(items, ["d", "c"]))).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    expect(ids(makeItem(items, ["a", "b", "c"]))).toEqual([["a", "b", "c"], ["d", "e"]]);
    expect(ids(removePhotos(items, ["d", "e"]))).toEqual([["a", "b", "c"]]);
  });

  it("finds a repeated SKU", () => {
    const same = setSku(items, "2", " mug ");
    expect(findSameSku(same, "2")?.id).toBe("1");
    expect(findSameSku(items, "2")).toBeUndefined();
  });

  it("undoes and redoes every change", () => {
    let h = startHistory(items);
    h = change(h, splitAt(h.present, "b"));
    h = change(h, mergeWithAbove(h.present, "1")); // no effect, so not a step
    expect(h.past).toHaveLength(1);
    const after = h.present;
    h = undo(h);
    expect(h.present).toBe(items);
    expect(undo(h)).toBe(h);
    expect(redo(h).present).toBe(after);
  });
});
