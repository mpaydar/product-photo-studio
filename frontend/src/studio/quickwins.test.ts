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
  it("maps the spec's keys", () => {
    expect(shortcutFor(press("z", { ctrlKey: true }))).toEqual({ kind: "undo" });
    expect(shortcutFor(press("Z", { ctrlKey: true, shiftKey: true }))).toEqual({ kind: "redo" });
    expect(shortcutFor(press("z", { metaKey: true, shiftKey: true }))).toEqual({ kind: "redo" });
    expect(shortcutFor(press("y", { ctrlKey: true }))).toEqual({ kind: "redo" });
    expect(shortcutFor(press("s", { metaKey: true }))).toEqual({ kind: "save" });
    expect(shortcutFor(press("b"))).toEqual({ kind: "compare" });
    expect(shortcutFor(press("1"))).toEqual({ kind: "look", index: 0 });
    expect(shortcutFor(press("4"))).toEqual({ kind: "look", index: 3 });
    expect(shortcutFor(press("l"))).toEqual({ kind: "listing" });
    expect(shortcutFor(press("Delete"))).toEqual({ kind: "delete" });
    expect(shortcutFor(press("Backspace"))).toEqual({ kind: "delete" });
    expect(shortcutFor(press("?", { shiftKey: true }))).toEqual({ kind: "help" });
    expect(shortcutFor(press("[", { code: "BracketLeft" }))).toEqual({ kind: "brush", step: -1 });
    expect(shortcutFor(press("ü", { code: "BracketRight", repeat: true }))).toEqual({ kind: "brush", step: 1 });
  });
  it("leaves other keys and held letters alone", () => {
    for (const k of ["e", "t", "5", "x", "ArrowLeft", "PageDown", "Escape"]) expect(shortcutFor(press(k))).toBeUndefined();
    expect(shortcutFor(press("b", { repeat: true }))).toBeUndefined();
    expect(shortcutFor(press("l", { altKey: true }))).toBeUndefined();
    expect(shortcutFor(press("L", { shiftKey: true }))).toBeUndefined();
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
      expect(shortcutFor(press("l", { target }))).toBeUndefined();
      expect(shortcutFor(press("Backspace", { target }))).toBeUndefined();
      expect(shortcutFor(press("z", { ctrlKey: true, target }))).toBeUndefined();
    }
    expect(busyTarget(box)).toBe(false);
    expect(shortcutFor(press("1", { target: slider }))).toBeUndefined();
    expect(shortcutFor(press("b", { target: element("DIV", ["[role=dialog]"]) }))).toBeUndefined();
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

describe("the whole listing as text", () => {
  it("title, condition, specifics and description, in that order", async () => {
    const { listingText } = await import("../listing/listingText");
    const { emptyListing } = await import("../listing/listing");
    const listing = { ...emptyListing(), category: "laptop" as const, brand: "Dell", model: "Latitude 7490", condition: "used_good" as const, tested: "yes" as const, included: ["Charger"] };
    const text = listingText(listing);
    const [title, condition, specifics, description] = text.trim().split("\n\n");
    expect(title).toContain("Dell Latitude 7490");
    expect(condition).toMatch(/^Condition: /);
    expect(specifics).toBe("Brand: Dell\nModel: Latitude 7490\nType: Laptop");
    expect(description.length).toBeGreaterThan(10);
    expect(listingText({ ...listing, title: { ebay: "My own title" } }).startsWith("My own title\n\n")).toBe(true);
  });
});
