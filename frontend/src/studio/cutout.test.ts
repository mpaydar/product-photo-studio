import { expect, it } from "vitest";
import { newEditState, withCutout } from "../editor/editState";
import { landCutout, type CutoutSources } from "./cutout";

const at = (cutout: number) => withCutout(newEditState(), cutout);
const model = { source: "model", based_on: null }, tap = (on: number) => ({ source: "tap", based_on: on });
const landed = (own: number, newest: number, sources?: CutoutSources) => landCutout(at(own), newest, sources).source.cutoutRevision;

it("a photo's first cutout lands in an edit without one", () => {
  expect(landCutout(newEditState(), 4).source).toMatchObject({ removeBackground: true, cutoutRevision: 4 });
});
it("Undo of a tap, then the page reloaded: the part stays back", () => {
  const state = at(1);
  expect(landCutout(state, 2, { 1: model, 2: tap(1) })).toBe(state);
  // Two taps, one undone; and the edge brush
  expect(landed(2, 3, { 1: model, 2: tap(1), 3: tap(2) })).toBe(2);
  expect(landed(1, 3, { 1: model, 2: tap(1), 3: { source: "edge_brush", based_on: 2 } })).toBe(1);
});
it("a tap here and another on a second device: each keeps its own", () => {
  expect(landed(2, 3, { 1: model, 2: tap(1), 3: tap(1) })).toBe(2);
});
it("retaken: the new photo's cutout lands, also when it was tapped already", () => {
  expect(landed(1, 3, { 1: model, 3: model })).toBe(3);
  expect(landed(1, 4, { 1: model, 3: model, 4: tap(3) })).toBe(4);
  expect(landed(2, 4, { 1: model, 2: tap(1), 4: tap(3) })).toBe(4);
});
it("the server doesn't say what made them: the newest, as before; never an older one", () => {
  expect(landed(1, 2)).toBe(2);
  expect(landed(1, 2, { 1: { source: null, based_on: null }, 2: { source: null, based_on: null } })).toBe(2);
  expect(landed(5, 2, { 2: model, 5: model })).toBe(5);
});
