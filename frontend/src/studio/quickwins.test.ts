import { describe, expect, it } from "vitest";
import { neighbour, placeLine } from "./photoOrder";
import { swipeStep } from "./swipe";
import { busyTarget, nextBrushSize, shortcutFor, type KeyPress } from "./shortcuts";
import { itemStem, slug, zipNames } from "./saveAll";

const photos = [{ key: "a" }, { key: "b" }, { key: "c" }];

describe("photo order", () => {
  it("steps to the neighbour without wrapping round", () => {
    expect(neighbour(photos, "b", 1)?.key).toBe("c");
    expect(neighbour(photos, "b", -1)?.key).toBe("a");
    expect(neighbour(photos, "c", 1)).toBeUndefined();
    expect(neighbour(photos, "a", -1)).toBeUndefined();
    expect(neighbour(photos, "gone", 1)).toBeUndefined();
  });
  it("says where the photo is, only when there are several", () => {
    expect(placeLine(photos, "b")).toBe("2 of 3");
    expect(placeLine([{ key: "a" }], "a")).toBeUndefined();
  });
});

describe("swipe", () => {
  it("left is next, right is previous", () => {
    expect(swipeStep({ dx: -120, dy: 10, time: 200 })).toBe(1);
    expect(swipeStep({ dx: 120, dy: -10, time: 200 })).toBe(-1);
  });
  it("counts 60 px at any speed, or a fast flick", () => {
    expect(swipeStep({ dx: -200, dy: 0, time: 900 })).toBe(1);
    expect(swipeStep({ dx: 30, dy: 0, time: 40 })).toBe(-1);
  });
  it("ignores short slow moves and mostly-vertical ones", () => {
    expect(swipeStep({ dx: -30, dy: 0, time: 300 })).toBeUndefined();
    expect(swipeStep({ dx: -10, dy: 0, time: 5 })).toBeUndefined();
    expect(swipeStep({ dx: -100, dy: 120, time: 200 })).toBeUndefined();
  });
});

const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: null, ...more });

describe("shortcuts", () => {
  it("maps the agreed keys", () => {
    expect(shortcutFor(press("e"))).toEqual({ kind: "erase" });
    expect(shortcutFor(press("B", { shiftKey: false }))).toEqual({ kind: "restore" });
    expect(shortcutFor(press("t"))).toEqual({ kind: "tap" });
    expect(shortcutFor(press("["))).toEqual({ kind: "brush", step: -1 });
    expect(shortcutFor(press("]", { repeat: true }))).toEqual({ kind: "brush", step: 1 });
    expect(shortcutFor(press("z", { ctrlKey: true }))).toEqual({ kind: "undo" });
    expect(shortcutFor(press("Z", { ctrlKey: true, shiftKey: true }))).toEqual({ kind: "redo" });
    expect(shortcutFor(press("z", { metaKey: true, shiftKey: true }))).toEqual({ kind: "redo" });
    expect(shortcutFor(press("y", { ctrlKey: true }))).toEqual({ kind: "redo" });
    expect(shortcutFor(press("s", { metaKey: true }))).toEqual({ kind: "save" });
    expect(shortcutFor(press("?", { shiftKey: true }))).toEqual({ kind: "help" });
    expect(shortcutFor(press("ArrowRight"))).toEqual({ kind: "photo", step: 1 });
    expect(shortcutFor(press("ArrowLeft"))).toEqual({ kind: "photo", step: -1 });
  });
  it("leaves other keys and held letters alone", () => {
    expect(shortcutFor(press("x"))).toBeUndefined();
    expect(shortcutFor(press("e", { repeat: true }))).toBeUndefined();
    expect(shortcutFor(press("e", { altKey: true }))).toBeUndefined();
    expect(shortcutFor(press("E", { shiftKey: true }))).toBeUndefined();
    expect(shortcutFor(press("c", { ctrlKey: true }))).toBeUndefined();
  });
  it("never fires while typing in a field", () => {
    // Stand-ins for page elements: the tests run without a page
    const element = (tagName: string, matches: string[], type = "") => {
      const el = { tagName, type, closest: (selector: string) => (selector.split(", ").some((s) => matches.includes(s)) ? el : null) };
      return el as unknown as EventTarget;
    };
    const text = element("INPUT", ["input"], "text");
    const area = element("TEXTAREA", ["textarea"]);
    const box = element("INPUT", ["input"], "checkbox");
    const slider = element("SPAN", ["[role=slider]"]);
    for (const target of [text, area]) {
      expect(busyTarget(target)).toBe(true);
      expect(shortcutFor(press("e", { target }))).toBeUndefined();
      expect(shortcutFor(press("z", { ctrlKey: true, target }))).toBeUndefined();
      expect(shortcutFor(press("ArrowLeft", { target }))).toBeUndefined();
    }
    expect(busyTarget(box)).toBe(false);
    expect(shortcutFor(press("ArrowLeft", { target: slider }))).toBeUndefined();
  });
  it("steps the brush along the slider's sizes, from any size", () => {
    expect(nextBrushSize(36, 1)).toBe(48);
    expect(nextBrushSize(36, -1)).toBe(28);
    expect(nextBrushSize(40, -1)).toBe(36);
    expect(nextBrushSize(108, 1)).toBe(108);
    expect(nextBrushSize(8, -1)).toBe(8);
  });
});

describe("Save all names", () => {
  it("names by item, numbered per item in the order chosen", () => {
    const dell = { brand: "Dell", model: "Latitude 7490", category: "laptop" as const, category_other: null };
    const sony = { brand: "Sony", model: null, category: "headphones" as const, category_other: null };
    const stems = [itemStem(dell, "IMG_1.jpg"), itemStem(sony, "IMG_2.jpg"), itemStem(dell, "IMG_3.jpg"), itemStem(undefined, "My Photo.HEIC")];
    expect(zipNames(stems, "jpg")).toEqual(["dell-latitude-7490_1.jpg", "sony-headphones_1.jpg", "dell-latitude-7490_2.jpg", "my-photo_1.jpg"]);
  });
  it("keeps names safe", () => {
    expect(slug("Café / Ünïcode: 12\"")).toBe("cafe-unicode-12");
    expect(itemStem(undefined, "....")).toBe("photo");
  });
});

describe("item names", () => {
  const name = (c: string) => ({ laptop: "Laptop" })[c] ?? c;
  it("brand and model, else brand and item, else the photo's name", async () => {
    const { itemName } = await import("./photoOrder");
    expect(itemName({ brand: "Dell", model: "Latitude 7490", category: "laptop", category_other: null }, "x.jpg", name)).toBe("Dell Latitude 7490");
    expect(itemName({ brand: null, model: null, category: "laptop", category_other: null }, "x.jpg", name)).toBe("Laptop");
    expect(itemName(undefined, "headphones.jpg", name)).toBe("headphones");
  });
});
