import { expect, it } from "vitest";
import { pickTip } from "./checks";
import { readCamTest } from "./camtest";
import { rateOf, SHAKE, shakeCounts, shakingOf, shutterOf } from "./shake";

const at = (rates: number[], every = 20) => rates.map((rate, i) => ({ at: i * every, rate }));

it("shake is the gyroscope's turn rate averaged over the last 300 ms, on and off limits apart", () => {
  expect(rateOf({ alpha: 3, beta: 4, gamma: 12 })).toBe(13);
  expect(rateOf(null)).toBeUndefined();
  expect(rateOf({ alpha: null, beta: 1, gamma: 1 })).toBeUndefined();
  // A steady hand reads a few degrees a second
  expect(shakingOf(at([3, 5, 4, 6, 2]), 80, false)).toBe(false);
  // A shake
  expect(shakingOf(at([30, 40, 35, 28]), 60, false)).toBe(true);
  // Settling between the limits: stays shaking if it was, stays steady if it wasn't (no flicker)
  const between = at([18, 18, 18]);
  expect(shakingOf(between, 40, true)).toBe(true);
  expect(shakingOf(between, 40, false)).toBe(false);
  // Old readings fall out of the window
  expect(shakingOf([{ at: 0, rate: 90 }, { at: SHAKE.windowMs + 50, rate: 2 }], SHAKE.windowMs + 50, true)).toBe(false);
  expect(shakingOf([], 0, true)).toBe(false);
});

it("shaking is a loud tip that holds back Ready, ahead of the frame's own blur", () => {
  const p = pickTip([{ id: "blur", ok: false, tip: "Hold still: the photo is blurry" }, { id: "shake", ok: false, tip: "Hold still" }]);
  expect(p).toMatchObject({ tip: "Hold still", loud: true, ready: false });
  expect(pickTip([{ id: "shake", ok: true }, { id: "blur", ok: true }]).ready).toBe(true);
});

it("camshake forces it for tester passes", () => {
  expect(readCamTest("http://x/?camshake=1#/").shake).toBe(true);
  expect(readCamTest("http://x/#/?camshake=0").shake).toBe(false);
  expect(readCamTest("http://x/?camshake=yes").shake).toBeUndefined();
});

it("the gyroscope's shake counts only when the frame isn't clearly sharp (supervisor: untested limits)", () => {
  expect(shakeCounts(true, { id: "blur", ok: true, crisp: true })).toBe(false);
  expect(shakeCounts(true, { id: "blur", ok: true, crisp: false })).toBe(true);
  expect(shakeCounts(true, { id: "blur", ok: false, tip: "x" })).toBe(true);
  // A forced test state says nothing about the frame
  expect(shakeCounts(true, { id: "blur", ok: true })).toBe(true);
  expect(shakeCounts(false, undefined)).toBe(false);
  expect(shakeCounts(undefined, undefined)).toBe(false);
});

it("at the shutter: the 300 ms mean and the last second's peak, for tuning on real phones", () => {
  const turns = [{ at: 0, rate: 80 }, { at: 800, rate: 10 }, { at: 900, rate: 20 }];
  expect(shutterOf(turns, 1000)).toEqual({ mean: 15, peak: 80 });
  expect(shutterOf(turns, 2500)).toBeUndefined();
});
