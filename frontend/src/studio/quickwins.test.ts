import { emptyListing, MARKETS } from "../listing/listing";
import { listingText } from "../listing/listingText";
import { describe, expect, it } from "vitest";
import { neighbour, placeLine } from "./photoOrder";
import { swipeStep } from "./swipe";
import { busyTarget, nextBrushSize, shortcutFor, takesArrows, type KeyPress } from "./shortcuts";
import { itemStem, leftOutNote, saveAllNames, slug, zipName } from "./saveAll";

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
    expect(shortcutFor(press("e"))).toEqual({ kind: "edge" });
    expect(shortcutFor(press("ü", { code: "BracketRight", repeat: true }))).toEqual({ kind: "brush", step: 1 });
  });
  it("leaves other keys and held letters alone", () => {
    for (const k of ["q", "t", "5", "x", "ArrowLeft", "PageDown"]) expect(shortcutFor(press(k))).toBeUndefined();
    expect(shortcutFor(press("b", { repeat: true }))).toBeUndefined();
    expect(shortcutFor(press("l", { altKey: true }))).toBeUndefined();
    expect(shortcutFor(press("L", { shiftKey: true }))).toBeUndefined();
    expect(shortcutFor(press("c", { ctrlKey: true }))).toBeUndefined();
  });
  it("closes the open tool with Escape, also from its text box, but never what a sheet or menu closes itself", () => {
    const inside = (role?: string) => ({ closest: (selector: string) => (role && selector.includes(role) ? {} : null) }) as unknown as EventTarget;
    expect(shortcutFor(press("Escape"))).toEqual({ kind: "close" });
    expect(shortcutFor(press("Escape", { target: inside() }))).toEqual({ kind: "close" });
    for (const role of ["menu", "dialog", "alertdialog"]) expect(shortcutFor(press("Escape", { target: inside(`[role=${role}]`) }))).toBeUndefined();
    // A sheet that just closed took the key; Escape also ends a word being composed (Japanese, Chinese…)
    expect(shortcutFor(press("Escape", { defaultPrevented: true }))).toBeUndefined();
    expect(shortcutFor(press("Escape", { isComposing: true }))).toBeUndefined();
    expect(shortcutFor(press("Escape", { repeat: true }))).toBeUndefined();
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
  it("leaves ← → (and PageUp, PageDown) to a focused slider, radio, select or tab, so Brightness never switches photo", () => {
    const element = (tagName: string, matches: string[], type = "") => {
      const el = { tagName, type, closest: (selector: string) => (selector.split(", ").some((s) => matches.includes(s)) ? el : null) };
      return el as unknown as EventTarget;
    };
    // The editor's Brightness and Contrast: a native range, which busyTarget rightly lets letters through
    const range = element("INPUT", ["input"], "range");
    expect(busyTarget(range)).toBe(false);
    expect(takesArrows(range)).toBe(true);
    expect(takesArrows(element("INPUT", ["input"], "radio"))).toBe(true);
    expect(takesArrows(element("SELECT", ["select"]))).toBe(true);
    for (const role of ["[role=slider]", "[role=radio]", "[role=tab]", "[role=listbox]", "[role=menu]"]) expect(takesArrows(element("DIV", [role]))).toBe(true);
    expect(takesArrows(element("INPUT", ["input"], "text"))).toBe(true);
    expect(takesArrows(element("SPAN", ["[contenteditable=true]"]))).toBe(true);
    // A button, a checkbox or the stage still let ← → switch photo
    expect(takesArrows(element("BUTTON", []))).toBe(false);
    expect(takesArrows(element("INPUT", ["input"], "checkbox"))).toBe(false);
    expect(takesArrows(element("DIV", []))).toBe(false);
    expect(takesArrows(null)).toBe(false);
    // Delete and Backspace from a focused slider or radio don't delete the photo; from a button (a photo tile) they do
    for (const target of [range, element("DIV", ["[role=radio]"])]) for (const k of ["Delete", "Backspace"]) expect(shortcutFor(press(k, { target }))).toBeUndefined();
    expect(shortcutFor(press("Delete", { target: element("BUTTON", []) }))).toEqual({ kind: "delete" });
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
  it("names by item and look; repeats get -2, untitled items are photo-1", () => {
    const dell = { brand: "Dell", model: "Latitude 7490", category: "laptop" as const, category_other: null };
    const sony = { brand: "Sony", model: null, category: "headphones" as const, category_other: null };
    const names = saveAllNames([
      { stem: itemStem(dell), look: "ebay", format: "jpg" },
      { stem: itemStem(sony), look: "white", format: "jpg" },
      { stem: itemStem(dell), look: "ebay", format: "jpg" },
      { stem: itemStem(undefined), look: "ebay", format: "jpg" },
      { stem: itemStem(dell), look: "ebay", format: "jpg" },
      { stem: "", look: "white", format: "png" },
    ]);
    expect(names).toEqual([
      "dell-latitude-7490-ebay.jpg", "sony-headphones-white.jpg", "dell-latitude-7490-ebay-2.jpg",
      "photo-1.jpg", "dell-latitude-7490-ebay-3.jpg", "photo-2.png",
    ]);
  });
  it("keeps names safe", () => {
    expect(slug("Café / Ünïcode: 12\"")).toBe("cafe-unicode-12");
    expect(itemStem(undefined)).toBe("");
    expect(itemStem({ brand: null, model: null, category: "other", category_other: "  " })).toBe("");
  });
  it("names the ZIP by the local date and says what was left out", () => {
    expect(zipName(new Date(2026, 11, 2, 23, 59))).toBe("photo-studio-2026-12-02.zip");
    expect(leftOutNote(0, true)).toBeUndefined();
    expect(leftOutNote(2, true)).toBe("2 photos are still processing, so they aren't in the ZIP.");
    expect(leftOutNote(1, false)).toBe("1 photo is still processing, so it isn't saved.");
  });
});

describe("listing text", () => {
  it("keeps every label and its value on one line, for every condition and marketplace", () => {
    const conditions = ["new_sealed", "open_box", "used_like_new", "used_good", "used_fair", "for_parts"] as const;
    for (const market of MARKETS) {
      for (const condition of conditions) {
        const text = listingText({ ...emptyListing(), category: "laptop", brand: "Dell", model: "Latitude E6430", condition }, market);
        const parts = text.split("\n\n");
        // The condition is one line; eBay's specifics are "Name: value" lines
        const said = parts.find((p) => p.startsWith("Condition: "));
        if (said) expect(said, `${market} ${condition}`).not.toContain("\n");
        const specifics = parts.find((p) => p.startsWith("Brand: "));
        for (const line of specifics?.split("\n") ?? []) expect(line, `${market} ${condition}`).toMatch(/^[A-Z][\w ]*: \S/);
      }
    }
    expect(listingText({ ...emptyListing(), brand: "Dell", condition: "used_good" }, "ebay")).toContain("Condition: Used – Good\n");
  });
});
