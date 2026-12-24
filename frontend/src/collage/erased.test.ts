import { expect, it } from "vitest";
import type { Stroke } from "../editor/editState";
import { arrange, newCollage } from "./build";
import { erasedLine, needsOriginal, showsErased } from "./erased";
import type { CollagePhoto } from "./build";

const stroke = (mode: Stroke["mode"]): Stroke => ({ mode, size: 0.1, points: [0.5, 0.5, 0.6, 0.5] });
const photo = (n: number, over: Partial<CollagePhoto> = {}): CollagePhoto => ({ key: `k${n}`, imageId: `i${n}`, width: 1200, height: 900, cutoutRevision: 1, editRevision: 0, screenshot: false, covers: [], ...over });
const crop = { x: 0.25, y: 0, width: 0.5, height: 1 };
const whole = (p: ReturnType<typeof newCollage>) => p.layers.map((l) => !l.edit.source.removeBackground);

it("a new collage starts from each photo as the seller left it", () => {
  const p = newCollage([photo(1, { crop, orient: { rotate: 90, flip: true }, brush: [stroke("erase")], cutoutRevision: 3 }), photo(2)]);
  expect(p.layers[0].edit).toMatchObject({ crop, orient: { rotate: 90, flip: true }, brush: [stroke("erase")], source: { removeBackground: true, cutoutRevision: 3 } });
  expect(p.layers[1].edit).toMatchObject({ crop: { x: 0, y: 0, width: 1, height: 1 }, brush: [] });
});

it("a photo with something erased starts cut out, though another has no cutout yet; no change of layout shows it", () => {
  const p = newCollage([photo(1, { brush: [stroke("erase")] }), photo(2, { cutoutRevision: 2 }), photo(3), photo(4, { cutoutRevision: null })]);
  // The second's cutout was changed after it was made, by a tap for one
  expect(whole(p)).toEqual([false, false, true, true]);
  const sizes = Object.fromEntries(p.layers.map((l) => [l.id, { width: 1200, height: 900 }]));
  for (const q of [arrange(p, sizes, { kind: "group" }), arrange(p, sizes, { shape: "wide" }), arrange(arrange(p, sizes, { kind: "group" }), sizes, { kind: "layout" })]) {
    expect(whole(q)).toEqual([false, false, true, true]);
  }
  expect(p.layers.filter((l) => showsErased(l))).toEqual([]);
});

it("something erased is never taken for a screenshot, which is shown whole", () => {
  expect(newCollage([photo(1, { screenshot: true, brush: [stroke("erase")] }), photo(2, { screenshot: true })]).layers.map((l) => l.kind)).toEqual(["photo", "screenshot"]);
});

it("says when a photo shown whole shows what was erased", () => {
  const [a, b, c] = newCollage([photo(1, { brush: [stroke("erase")] }), photo(2, { cutoutRevision: 2 }), photo(3, { brush: [stroke("restore")] })]).layers
    .map((l) => ({ ...l, edit: { ...l.edit, source: { ...l.edit.source, removeBackground: false } } }));
  expect([a, b, c].map(showsErased)).toEqual(["yes", "maybe", undefined]);
  expect(erasedLine(["Front.jpg"], true)).toBe("Front is shown whole now, so what you erased on it shows again.");
  expect(erasedLine(["Front.jpg", "Back.jpg"], true)).toBe("Front, Back are shown whole now, so what you erased on them shows again.");
  expect(erasedLine(["Front.jpg"], false)).toBe("Front is shown whole now. Anything you erased on it shows again.");
});

it("strokes that brought something back need the photo itself", () => {
  const [a, b] = newCollage([photo(1, { brush: [stroke("restore")] }), photo(2, { brush: [stroke("erase")] })]).layers;
  expect([a, b].map(needsOriginal)).toEqual([true, false]);
  expect(needsOriginal({ ...a, edit: { ...a.edit, source: { ...a.edit.source, removeBackground: false } } })).toBe(false);
});
