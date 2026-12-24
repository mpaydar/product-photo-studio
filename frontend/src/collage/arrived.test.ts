import { expect, it } from "vitest";
import { newEditState } from "../editor/editState";
import { withArrivedCutouts } from "./arrived";
import type { PictureState } from "./pictureState";

const layer = (id: string, cutoutRevision: number | null, removeBackground = cutoutRevision !== null, kind = "photo") =>
  ({ id, kind, edit: { ...newEditState(cutoutRevision), source: { removeBackground, originalRevision: null, cutoutRevision } } });
const picture = (kind: string, ...layers: ReturnType<typeof layer>[]) =>
  ({ kind, layers, design: { photoKeys: Object.fromEntries(layers.map((l) => [l.id, `photo-${l.id}`])) } }) as unknown as PictureState;
const sources = (p: PictureState) => p.layers.map((l) => [l.edit.source.cutoutRevision, l.edit.source.removeBackground]);
const revisions: Record<string, number> = { "photo-a": 1, "photo-b": 1 };
const arrived = (p: PictureState) => withArrivedCutouts(p, (key) => revisions[key]);

it("a version the photo was left with is never swapped for the list's: what was tapped away would show again", () => {
  const p = picture("grid", layer("a", 2), layer("b", 1));
  // The very same picture, so no change is saved either
  expect(arrived(p)).toBe(p);
  expect(arrived(picture("group", layer("a", 2, false))).layers[0].edit.source).toMatchObject({ cutoutRevision: 2, removeBackground: false });
});

it("a layer without one takes the cutout that arrived: shown in a group, only kept ready elsewhere", () => {
  expect(sources(arrived(picture("grid", layer("a", null), layer("b", 3))))).toEqual([[1, false], [3, true]]);
  expect(sources(arrived(picture("group", layer("a", null), layer("b", null, false, "screenshot"))))).toEqual([[1, true], [1, false]]);
});

it("no cutout yet: waits", () => {
  const p = picture("group", layer("c", null));
  expect(arrived(p)).toBe(p);
});
