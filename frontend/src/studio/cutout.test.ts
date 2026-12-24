import { expect, it } from "vitest";
import { newEditState, readEditState, withCutout } from "../editor/editState";
import { landCutout } from "./cutout";

it("a photo's first cutout lands in an edit without one", () => {
  expect(landCutout(newEditState(), 4).source).toMatchObject({ removeBackground: true, cutoutRevision: 4 });
});
it("erased here by a tap, and another cutout made on another device: what was erased stays erased", () => {
  const erased = withCutout(newEditState(), 5);
  expect(landCutout(erased, 7)).toBe(erased);
  expect(landCutout(erased, 1)).toBe(erased);
});
it("retaken on another device: the new picture's cutout never goes under the old look", () => {
  const old = readEditState({ ...withCutout(newEditState(), 1), covers: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.1, color: "#14161a" }] });
  expect(landCutout(old, 9)).toBe(old);
});
